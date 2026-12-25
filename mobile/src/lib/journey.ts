import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import {
  type BackgroundPermission,
  BusLiveActivity,
  type DeviceLocation,
  type JourneyAction,
  type JourneyLiveActivityState,
} from "../../modules/bus-live-activity";
import { requestBusAlerts, sendBusAlert } from "./bus-alerts";
import {
  addJourneyHistory,
  getAlertPreferences,
  getWalkSpeed,
  recordWalkSample,
  updateHistoryReport,
} from "./bus-preferences";
import {
  applyCongestionToPattern,
  type CorridorCongestion,
  estimateCorridorCongestion,
  formatCongestionNote,
  MIN_CONGESTION_MS,
} from "./bus-congestion";
import {
  findCompetingOnwardBuses,
  findTransferPairs,
  optimizeTransferInPattern,
} from "./common-stop-transfer";
import {
  dayKindOf,
  getOutlook,
  type HistorySuggestion,
  historyPairs,
  type LegHistory,
  type RouteOutlook,
  suggestFromHistory,
} from "./delay-history";
import { historyLookup, loadHistory } from "./delay-history-store";
import {
  getLikelyDeparture,
  noteCalls,
  noteLegs,
  settleDelays,
} from "./delay-store";
import {
  type ActiveVehicle,
  type BusProgress,
  fetchActiveVehicles,
  fetchQuayCalls,
  fetchRoute,
  fetchTrip,
  fetchTripInfo,
  fetchVehicle,
  getBusProgress,
  NO_LIVE_GRACE_MS,
  resolveVehicleStopPosition,
  type TripCall,
  type TripInfo,
  type VehiclePosition,
} from "./entur";
import {
  type Flexible,
  type FlexibleOption,
  rankOptions,
} from "./flexible-stop";
import {
  describePattern,
  estimatePlan,
  getDepartedAt,
  getLeaveBy,
  getLiveTimes,
  getNextStop,
  getStep,
  type JourneyStep,
  metresBetween,
  formatWhen,
  placeName,
  withRide,
} from "./journey-logic";
import {
  type Baseline,
  buildReport,
  describeActivity,
  formatDuration,
  type JourneyActivity,
  type JourneyChange,
  type JourneyReport,
  recordActivity,
} from "./journey-report";
import { setKeepAlive } from "./keep-alive";
import {
  getCurrentTrackedLocation,
  getLocationPermission,
  requestLocationPermission,
  setLocationLowPower,
  setLocationTracking,
} from "./location";
import { addRecentPlace, type Place } from "./places";
import { codespaceAt, codespaceOf, regionAt, regionOf } from "./regions";
import { getBusApproachPath } from "./route-shape";
import { fetchRuterVehiclesNear } from "./ruter-vehicles";
import {
  decodePolyline,
  getDistanceToStop,
  type LatLon,
  type Sightline,
} from "./sightline";
import { getSightline, sightlineKey } from "./sightline-store";
import { legLook, lookColors } from "./transport-colors";
import type { WatchTripState } from "./trip-sender";
import {
  type Coordinates,
  isTransit,
  patternSignature,
  planTightTrips,
  planTrip,
  planWalk,
  routeKey,
  TIGHT_SLOW_MS,
  type TripLeg,
  type TripOrigin,
  type TripPattern,
} from "./trip-planner";
import {
  type ArrivalChain,
  type ChainAnchor,
  planChainByArrival,
} from "./trip-chain";
import { watchTrip } from "./watch-trip";
import {
  analyzeMotion,
  createVehicleTracker,
  isFreshAccurateLocation,
  listNearbyVehicles,
  pushTrackPoint,
  resetVehicleTracker,
  shouldSwitchRidingBus,
  type TrackPoint,
  updateVehicleTracker,
  type VehicleCandidate,
} from "./vehicle-matcher";

const JOURNEY_KEY = "bragster.journey";
/** The last trip you got to the end of, with its report */
const LAST_JOURNEY_KEY = "bragster.journey.last";
/** How long the report of a trip can be opened again */
const REPORT_AGE_MS = 12 * 60 * 60 * 1000;

/** How often it's checked where you and the bus are */
const TICK_MS = 4 * 1000;
/** How often a better route is looked for, when nothing has happened */
const REPLAN_MS = 30 * 1000;
/** Slower replan interval while staying at a long stopover or waiting to leave */
const IDLE_REPLAN_MS = 2 * 60 * 1000;
/** Even slower while it's more than `FAR_AWAY_MS` until you leave, like overnight */
const FAR_REPLAN_MS = 15 * 60 * 1000;
const FAR_AWAY_MS = 60 * 60 * 1000;
/** Threshold before switching back to high-accuracy GPS / normal replan */
const IDLE_WAKE_BEFORE_MS = 10 * 60 * 1000;
/** How many other ways to the next place are shown */
const MAX_ALTERNATIVES = 3;
/** Another route is only suggested when it gets you there this much earlier */
const SUGGEST_MS = 2 * 60 * 1000;
/** How long before the bus you're on is at its next stop it's planned from */
const RIDE_MARGIN_MS = 30 * 1000;
/** A trip that hasn't got there after this long is forgotten, with its stays */
const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const getMaxAge = (journey: Journey) =>
  MAX_AGE_MS +
  journey.stopovers.reduce((sum, stopover) => sum + stopover.minutes, 0) *
    60 *
    1000 +
  (journey.schedule
    ? Math.max(0, journey.schedule.time - journey.startedAt)
    : 0);
/** How long it's said why the route was changed */
const NOTICE_MS = 2 * 60 * 1000;
/** How long the Lock Screen keeps showing that you're there */
const ARRIVED_DISMISS_S = 2 * 60;

/** This far from where you were, you've set off for the bus */
const SET_OFF_M = 60;
/** This close, you're there */
const ARRIVED_M = 60;
/** This close to the end of a walk, it's done */
const LEG_DONE_M = 40;
/** This far from a stop on the way, you've left it */
const LEFT_M = 150;
/**
 * A stop on the way can be marked as done this close to it, also before
 * it has been noticed you got there, as the GPS is poor inside shops
 */
const NEAR_M = 250;
/** Leaving this much before the time is up is leaving early */
const EARLY_MS = 60 * 1000;
/** This far from the stop after the bus has left it, you may be on it */
const BOARDED_M = 60;
/** This close to the bus, you're on it. Its position is some seconds old. */
const ON_BUS_M = 300;
/** How often a flexible stop you're on your way to is picked again */
const REPICK_MS = 5 * 60 * 1000;
/** This close to the one picked, it's not picked again */
const PICKED_NEAR_M = 400;
/** This far from the bus, you're not on it any more */
const OFF_BUS_M = 400;
/** How far from the bus while it is stopped at leg.to counts as having alighted */
const ALIGHTED_FROM_BUS_M = 90;
/** How many checks in a row it takes to say you missed or left the bus */
const SURE_TICKS = 5;
/**
 * How long after the bus left the stop you're still there before it has
 * left without you. A bus you're on takes some seconds to get away from the
 * stop, and the GPS is a little behind.
 */
const LEFT_SURE_MS = 20 * 1000;
/** How many checks in a row the bus has to be gone, after that */
const LEFT_SURE_TICKS = 2;
/** The bus's GPS is only trusted to say you're not on it when this new */
const FRESH_BUS_MS = 20 * 1000;
/**
 * How long before the bus leaves its stop it's followed while you walk
 * there, so it's noticed right away if it leaves before you get there
 */
const WATCH_AHEAD_MS = 10 * 60 * 1000;
/** Buses this far ahead still show their live position on the map */
const LIVE_BUS_AHEAD_MS = 60 * 60 * 1000;
/** How often a bus that far ahead is looked for, until it's soon there */
const FAR_BUS_REFRESH_MS = 30 * 1000;
/** Proactive alert window before leaving a stopover or scheduled start */
const LEAVE_SOON_MS = 2 * 60 * 1000;
/** This far from the stop, a bus near you may be one you got on instead */
const OTHER_BOARD_M = 90;
/** You must have been at the stop this recently to have got on there */
const AT_STOP_RECENT_MS = 3 * 60 * 1000;
/** How long the list of buses around is reused */
const OTHER_VEHICLES_MS = 6 * 1000;
/** How long a bus corridor congestion measurement is cached */
const CONGESTION_CACHE_MS = 30 * 1000;
/** Max straight-line distance from next stop to destination to consider walking off a jammed bus */
const WALK_OFF_MAX_M = 2500;
/** How long after the bus leaves leg.to before assuming you alighted when near the stop */
const ALIGHT_CONFIRM_MS = 12 * 1000;
/** Max fallback wait after leg.to departure if GPS is unavailable */
const ALIGHT_TIMEOUT_MS = 30 * 1000;

/** Future departure / arrival target */
export interface JourneySchedule {
  mode: "leaveAt" | "arriveBy";
  /** Target timestamp in ms */
  time: number;
}

/** Stopover draft passed when creating a trip with stops upfront */
export interface DraftStopover {
  place: Place;
  minutes: number;
  flexible?: {
    query: string;
    label: string;
    options: FlexibleOption[];
  } | null;
}

/** A stop on the way, to stay at for a while */
export interface Stopover {
  id: string;
  place: Place;
  /** How long to stay */
  minutes: number;
  /** Set when you get there */
  arrivedAt: number | null;
  /** Set when you've left it, or the time is up */
  done: boolean;
  /** When you left it, or said you were done there */
  leftAt?: number | null;
  /**
   * Set when it's any of a kind, like "a Rema 1000": `place` is then the
   * one picked, the one that gets you on soonest. Picked again on the way.
   */
  flexible?: Flexible | null;
}

export interface Journey {
  id: string;
  destination: Place;
  /** In the order they're gone to, before the destination */
  stopovers: Stopover[];
  /** Whether electric scooters and bikes are used. Off unless turned on. */
  useRentals: boolean;
  /** Mostly by bus: long walks are avoided, also when they're quicker */
  preferTransit?: boolean;
  /** Optional "leave at" / "arrive by" schedule until departure begins */
  schedule?: JourneySchedule | null;
  /** When to be there by, kept after you've set off, unlike `schedule` */
  arriveBy?: number | null;
  /** Where the trip started, used to detect early departure on scheduled trips */
  origin?: Coordinates | null;
  startedAt: number;
  arrivedAt: number | null;
  /** What you've done so far, for the report at the end */
  activities: JourneyActivity[];
  /** What has changed the route on the way */
  changes: JourneyChange[];
  /**
   * The first whole route for the trip as it is now, to compare with at the
   * end. Null until it's found, and again when the trip is changed.
   */
  baseline: Baseline | null;
}

/** A part of the trip after the one you're on, from a stop on the way */
export interface LaterPart {
  from: Place;
  to: Place;
  /** How long is stayed at `from` before it */
  minutes: number;
  /** The stop on the way `from` is */
  stopoverId: string | null;
  /** Null when no route was found */
  pattern: TripPattern | null;
}

export interface JourneyState {
  journey: Journey | null;
  /** Where the phone is, null before the GPS has found it */
  location: DeviceLocation | null;
  /** Null until it's been asked for */
  permission: BackgroundPermission | null;
  /** The route to the next place: a stop on the way, or the destination */
  plan: TripPattern | null;
  /** Which of its legs you're on */
  legIndex: number;
  /** Whether you're on the bus of that leg, and not waiting for it */
  isRiding: boolean;
  /**
   * The bus of that leg, on its way to your stop or to where you get off.
   * While walking, it's the next bus, so its progress can be shown already.
   */
  bus: { progress: BusProgress; inSight: boolean } | null;
  /** Live GPS position of the active transit leg's vehicle, for RouteMap */
  vehicle: VehiclePosition | null;
  /** The bus's own route from where it is to the stop it picks you up at */
  busApproach: LatLon[] | null;
  /** Sightline for the current wait stop, for RouteMap */
  sightline: Sightline | null;
  /** True while waiting for a future "leave at" / "arrive by" departure time */
  isWaitingToLeave: boolean;
  /**
   * Whether you've started on the way to the next bus, so it's counted down
   * to when you're at the stop rather than to when to set off
   */
  hasSetOff: boolean;
  /** What past delays say about the route and the other ways, by signature */
  outlooks: Record<string, RouteOutlook>;
  /** What past delays say about each bus, by `legKey` */
  legHistory: Record<string, LegHistory>;
  /** Another route that past delays say is a better bet */
  historySuggestion: HistorySuggestion | null;
  /** The parts after the next place */
  later: LaterPart[];
  /** When you're at the destination, with every stop on the way */
  arrival: number | null;
  /** A route that gets you to the next place earlier, to switch to */
  suggestion: {
    pattern: TripPattern;
    savesMs: number;
    reason?: string | null;
  } | null;
  /** Live bus-only corridor congestion ahead on the active/upcoming bus ride */
  congestion: CorridorCongestion | null;
  /** Other ways to the next place, the one that gets there first first */
  alternatives: TripPattern[];
  /** Why the route was changed without asking, like a missed bus */
  notice: string | null;
  /** What to do now */
  step: JourneyStep | null;
  /** How it went, once you're there */
  report: JourneyReport | null;
  /** True right after arrival while fetching actual bus times for the report */
  isBuildingReport: boolean;
  /** True when user manually refreshes a non-final trip report */
  isRefreshingReport: boolean;
  isPlanning: boolean;
  error: string | null;
  /** Whether it's on the Lock Screen. False once it's been swiped away. */
  isShowing: boolean;
}

const EMPTY: JourneyState = {
  journey: null,
  location: null,
  permission: null,
  plan: null,
  legIndex: 0,
  isRiding: false,
  bus: null,
  vehicle: null,
  busApproach: null,
  sightline: null,
  isWaitingToLeave: false,
  later: [],
  arrival: null,
  suggestion: null,
  congestion: null,
  alternatives: [],
  notice: null,
  step: null,
  report: null,
  isBuildingReport: false,
  isRefreshingReport: false,
  isPlanning: false,
  error: null,
  isShowing: false,
  hasSetOff: false,
  outlooks: {},
  legHistory: {},
  historySuggestion: null,
};

let state = EMPTY;
const listeners = new Set<() => void>();

function setState(next: Partial<JourneyState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

// What's kept between checks, but not shown
let needsPlan = false;
let isReplanning = false;
/** Which schedule (`mode:time`) the current `state.plan` was planned for */
let plannedScheduleKey: string | null = null;
const scheduleKeyOf = (schedule?: JourneySchedule | null) =>
  schedule ? `${schedule.mode}:${schedule.time}` : null;
/** Where you were when the walk to the next bus was to start */
let setOffFrom: Coordinates | null = null;
/** When you actually started walking (for accurate adaptive walk speed) */
let setOffAt: number | null = null;
/** What was last said about a changed route, and when it was first seen */
let noticeSeen: { notice: string; at: number } | null = null;
let lastPlannedAt = 0;
/** How many checks in a row the bus has been gone, or you've been off it */
let unsureTicks = 0;
/** When the bus you were waiting for was first seen to have left */
let departedSeenAt: number | null = null;
/** When the bus you were riding was first seen to have left leg.to */
let alightDepartedAt: number | null = null;
/** Consecutive checks confirming you stayed on past leg.to */
let stayedOnTicks = 0;
/**
 * What happened that you have to do something about, like a bus that left
 * without you. Said with a sound on the Lock Screen once the new route is
 * found, see updateStep.
 */
let pendingAlert: { text: string; at: number; body?: string } | null = null;
/** The last of them, which the Live Activity shows bigger while it's said */
let alerted: { text: string; at: number } | null = null;
/** Keys of proactive reminders already sent so they don't repeat */
const sentReminders = new Set<string>();
/** Whether GPS is currently in low-power mode */
let isLowPowerGps = false;
/** The route that was suggested and turned down, so it isn't again */
let dismissed: string | null = null;
/** Why the next route is another, like being done early at a shop */
let switchReason: string | null = null;
/**
 * The bus you're on while there's no plan, like after staying on past your
 * stop, so the next one is planned from the stops it gets to
 */
let rideOn: TripLeg | null = null;
/** Whether the next flexible stop is to be picked again, like after a change */
let needsRepick = false;
let isRepicking = false;
/** The stops of the buses in the plan, with their real times */
const callsByJourney = new Map<string, TripCall[]>();
/** The road each trip follows, decoded once, for the live bus map */
const routesByJourney = new Map<string, LatLon[] | null>();
const routeLoads = new Map<string, Promise<LatLon[] | null>>();
let vehicle: VehiclePosition | null = null;
/** Every bus out around, to find one you got on instead of the planned */
let activeVehicles: {
  at: number;
  /** Who runs them, and the trip they're compared to */
  key: string;
  list: ActiveVehicle[];
} | null = null;
/** Recent fresh accurate GPS fixes for speed/heading & boarding inference */
let userTrack: TrackPoint[] = [];
/** Sliding-window multi-candidate vehicle matcher */
const vehicleTracker = createVehicleTracker();
/** Cached live bus-only corridor congestion */
let congestionCache: {
  key: string;
  at: number;
  value: CorridorCongestion;
} | null = null;
/** When the bus further ahead was last looked for, so it isn't every tick */
let farBusFetch: { key: string; at: number } | null = null;
/** The last trip you were seen waiting at a stop for */
let lastAtStop: { journeyId: string; at: number } | null = null;
/** The line and stops of other buses, for the one you got on */
const otherCalls = new Map<string, TripInfo | null>();
/** How far away the bus is seen from the stops waited at. Null: none. */
const sightlines = new Map<string, Sightline | null | "working">();
/** Routes for the later parts, by where from, where to and when */
const laterCache = new Map<string, TripPattern | null>();
/** Onward routes from a transfer hub, to spot competing lines across split platforms */
const hubOnwardsCache = new Map<string, { at: number; patterns: TripPattern[] }>();
const HUB_ONWARDS_CACHE_MS = 2 * 60 * 1000;

function resetProgress() {
  unsureTicks = 0;
  departedSeenAt = null;
  alightDepartedAt = null;
  stayedOnTicks = 0;
  vehicle = null;
}

const isAccurate = (location: DeviceLocation, now = Date.now()) =>
  isFreshAccurateLocation(location, now);

/** Local YYYY-MM-DD operating date fallback when Entur omits serviceJourney.date */
function todayLocalDate(now = Date.now()): string {
  // Transit operating days roll over around 04:00 local time
  const shifted = new Date(now - 4 * 60 * 60 * 1000);
  const y = shifted.getFullYear();
  const m = String(shifted.getMonth() + 1).padStart(2, "0");
  const d = String(shifted.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Says `text` with a sound and a buzz on the Lock Screen, and in the
 * Dynamic Island, at the next update. Not again for the same thing.
 */
function alertAbout(text: string, body?: string) {
  if (alerted?.text === text && Date.now() - alerted.at < NOTICE_MS) return;
  pendingAlert = { text, at: Date.now(), body };
}

/**
 * Says once that a bus without live data may have left, while keeping it as
 * an option for the rest of the grace period. The alert is sent right away
 * with its own body instead of waiting for a new route.
 */
function warnNoLiveMayHaveLeft(
  line: string | null,
  journeyId: string | null,
  fromPosition: number | null,
  progress: BusProgress,
  now = Date.now(),
) {
  if (
    !progress.noLive ||
    fromPosition === null ||
    now < progress.stop.expectedDeparture.getTime() ||
    now >=
      progress.stop.expectedDeparture.getTime() + NO_LIVE_GRACE_MS
  ) {
    return;
  }
  const key = `no-live-may-have-left:${state.journey?.id ?? ""}:${journeyId}:${fromPosition}`;
  if (sentReminders.has(key)) return;
  sentReminders.add(key);
  alertAbout(
    `Line ${line ?? "bus"} may have left`,
    `No live tracking. Still following it for up to ${NO_LIVE_GRACE_MS / 60_000} min; other routes are still shown.`,
  );
}

/** Not waited for longer than this for the new route, to say it */
const ALERT_WAIT_MS = 15 * 1000;

async function saveJourney(journey: Journey | null) {
  await (
    journey
      ? AsyncStorage.setItem(JOURNEY_KEY, JSON.stringify(journey))
      : AsyncStorage.removeItem(JOURNEY_KEY)
  ).catch(() => {});
}

function updateJourney(change: Partial<Journey>) {
  if (!state.journey) return;
  const journey = { ...state.journey, ...change };
  setState({ journey });
  void saveJourney(journey);
}

/**
 * Where you're going next, and from where. While you're at a stop on the
 * way, it's planned from there, for when the time is up.
 */
function getTarget(journey: Journey) {
  const left = journey.stopovers.filter((stopover) => !stopover.done);
  const staying = left[0]?.arrivedAt != null ? left[0] : null;
  const ahead = staying ? left.slice(1) : left;
  return {
    staying,
    /** The stop on the way that's next, null when it's the destination */
    stopover: ahead[0] ?? null,
    place: ahead[0]?.place ?? journey.destination,
    /** The places after it, in order */
    after: [...ahead.slice(1).map((s) => s.place), journey.destination].slice(
      ahead[0] ? 0 : 1,
    ),
    afterMinutes: ahead.map((stopover) => stopover.minutes),
    /** The stops on the way the parts after it start from */
    afterIds: ahead.map((stopover) => stopover.id),
  };
}

const stayingUntil = (stopover: Stopover) =>
  (stopover.arrivedAt ?? 0) + stopover.minutes * 60 * 1000;

function toActivityState(
  step: JourneyStep,
  journey: Journey,
): JourneyLiveActivityState {
  const { suggestion, notice, arrival } = state;
  const finishable = getFinishableStopover(journey, state.location);
  return {
    step: step.kind,
    headline: step.headline,
    detail: step.detail,
    line: step.line,
    countdownTo: step.countdownTo ? step.countdownTo / 1000 : null,
    countdownLabel: step.countdownLabel,
    secondaryCountdownTo: step.secondaryCountdownTo
      ? step.secondaryCountdownTo / 1000
      : null,
    secondaryCountdownLabel: step.secondaryCountdownLabel,
    destination: journey.destination.name,
    arrival: arrival ? arrival / 1000 : null,
    inSight: step.inSight,
    noLiveTracking: step.noLiveTracking,
    mayHaveLeft: step.mayHaveLeft,
    progressStart: step.progress ? step.progress.start / 1000 : null,
    progressEnd: step.progress ? step.progress.end / 1000 : null,
    notice: suggestion
      ? `${Math.round(suggestion.savesMs / 60000)} min faster route found`
      : notice,
    urgent: !suggestion && notice !== null && notice === alerted?.text,
    vehicleMode: step.vehicleMode,
    canSwitch: suggestion !== null,
    canFinishStopover: finishable !== null && !suggestion,
    canStartTrip:
      !suggestion &&
      (state.isWaitingToLeave ||
        (step.kind === "walk" &&
          !state.hasSetOff &&
          step.secondaryCountdownTo !== null)),
  };
}

function toWatchState(step: JourneyStep, journey: Journey): WatchTripState {
  const {
    canSwitch: _switch,
    canFinishStopover: _finish,
    canStartTrip: _start,
    vehicleMode: _mode,
    ...shown
  } = toActivityState(step, journey);
  // The watch has a black screen
  const lineColors = step.look ? lookColors(step.look, true) : null;
  return { ...shown, lineColors };
}

/**
 * What past delays say about the next bus, when it shows it's less late
 * than it has usually been, like line 18 at Lerkendal that often looks on
 * time right before it leaves but isn't
 */
function getHistoryNote() {
  const bus = state.plan?.legs.slice(state.legIndex).find(isTransit);
  if (!bus || state.isRiding || bus.aimedStart == null) return null;
  const history = state.legHistory[legKey(bus)];
  const usual = history?.departure?.usual;
  if (!history || usual == null || usual < 2 * 60 * 1000) return null;
  if (bus.start - bus.aimedStart > usual - 60 * 1000) return null;
  const minutes = Math.round(usual / 60000);
  return (history.snapBack ?? 0) >= 0.15
    ? `Past days: often looked on time just before, still left ~${minutes} min late`
    : `Past days: usually left ~${minutes} min late`;
}

/** Works out what to do now, and puts it on the Lock Screen */
async function updateStep() {
  const { journey } = state;
  if (!journey) return;
  const { staying } = getTarget(journey);
  const step = getStep({
    destination: journey.destination.name,
    plan: state.plan,
    legIndex: state.legIndex,
    isRiding: state.isRiding,
    location: state.location,
    staying: staying
      ? { name: staying.place.name, until: stayingUntil(staying) }
      : null,
    scheduled: journey.schedule ?? null,
    isWaitingToLeave: state.isWaitingToLeave,
    bus: state.bus,
    hasArrived: journey.arrivedAt !== null,
    hasSetOff: state.hasSetOff,
    walkSpeed: getWalkSpeed(),
    historyNote: getHistoryNote(),
    congestionNote: formatCongestionNote(state.congestion),
    congestionExtraMs:
      state.isRiding && state.congestion ? state.congestion.totalExtraMs : 0,
    problem:
      state.error ??
      (state.permission === "denied"
        ? "Allow location to plan from where you are"
        : null),
  });
  setState({ step });
  if (journey.arrivedAt === null && state.location && !state.isWaitingToLeave) {
    const leg = state.plan?.legs[state.legIndex];
    const doing = staying
      ? ({
          kind: "stay",
          line: null,
          text: `At ${staying.place.name}`,
        } as const)
      : leg
        ? describeActivity(leg, state.isRiding)
        : null;
    if (doing) {
      const activities = recordActivity(journey.activities, doing, Date.now());
      const next = { ...journey, activities };
      setState({ journey: next });
      // Only kept on the phone when something new is started
      if (activities.length !== journey.activities.length) {
        void saveJourney(next);
      }
    }
  }
  // Once there's a new route to say, or none is found (or proactive alert with custom body)
  const isRouteKnown = !state.isPlanning && (state.plan || state.error);
  const alert =
    pendingAlert &&
    (pendingAlert.body !== undefined ||
      isRouteKnown ||
      Date.now() - pendingAlert.at > ALERT_WAIT_MS)
      ? {
          title: pendingAlert.text,
          body:
            pendingAlert.body ??
            (state.plan
              ? `New route: ${[step.headline, step.detail].filter(Boolean).join(" · ")}`
              : (state.error ?? "Finding a new route")),
        }
      : null;
  if (alert) {
    pendingAlert = null;
    alerted = { text: alert.title, at: Date.now() };
    // On the Lock Screen, it's the Live Activity's sound
    if (AppState.currentState === "active") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
  }
  const isNotified =
    alert !== null && journey.arrivedAt === null
      ? await sendBusAlert(alert)
      : false;
  if (journey.arrivedAt === null) {
    void watchTrip.update(toWatchState(step, journey));
  }
  if (BusLiveActivity && state.isShowing && journey.arrivedAt === null) {
    const isShowing = await BusLiveActivity.updateJourney(
      journey.id,
      toActivityState(step, journey),
      isNotified ? null : alert,
    ).catch(() => false);
    if (state.journey?.id === journey.id) setState({ isShowing });
  }
}

function addChange(change: Omit<JourneyChange, "at">) {
  const journey = state.journey;
  if (!journey) return;
  updateJourney({
    changes: [...journey.changes, { ...change, at: Date.now() }],
  });
}

/** The buses and rented rides of a route, and where they're taken */
const rideKeys = (pattern: TripPattern) =>
  pattern.legs
    .filter((leg) => isTransit(leg) || leg.rented)
    .map((leg) =>
      isTransit(leg)
        ? `${leg.journeyId}:${leg.to.quayId}`
        : `${leg.mode}:${leg.network}`,
    );

/**
 * Notes that another route than the first one is taken, for the report at
 * the end. A route with only rides of the first one is still the first one.
 */
function noteSwitch(pattern: TripPattern, reason: string | null) {
  const baseline = state.journey?.baseline;
  if (!baseline) return;
  const known = new Set(
    baseline.parts.flatMap((part) => rideKeys(part.pattern)),
  );
  const keys = rideKeys(pattern);
  // Walking all the way instead of taking its buses is another route too
  const isWalkInstead = keys.length === 0 && known.size > 0;
  if (!isWalkInstead && keys.every((key) => known.has(key))) return;
  const route = describePattern(pattern);
  addChange({
    kind: "switch",
    text: `Switched to ${route.charAt(0).toLowerCase()}${route.slice(1)}`,
    reason,
  });
}

/**
 * Other ways than `chosen` to show, the ones that go another way first, like
 * from another stop or with another line, as they're the ones to choose
 * between. Later buses the same way are only added when there's room.
 */
function pickAlternatives(chosen: TripPattern, others: TripPattern[]) {
  const seen = new Set([routeKey(chosen)]);
  const tightWays: TripPattern[] = [];
  const otherWays: TripPattern[] = [];
  const sameWays: TripPattern[] = [];
  for (const other of others) {
    const key = routeKey(other);
    if (seen.has(key)) {
      sameWays.push(other);
    } else {
      seen.add(key);
      if (other.legs.some((leg) => leg.tightMs)) tightWays.push(other);
      else otherWays.push(other);
    }
  }
  // A tight way is there to be seen, so it gets one place more than the rest
  const limit = MAX_ALTERNATIVES + (tightWays.length > 0 ? 1 : 0);
  return [...tightWays, ...otherWays, ...sameWays]
    .slice(0, limit)
    .sort((a, b) => a.end - b.end);
}

/** Starts following `pattern`, from its first leg */
function adopt(pattern: TripPattern, isRiding: boolean) {
  const previous = state.plan?.legs[state.legIndex];
  // Already at the stop, the walk to it is done
  let legIndex = 0;
  const { location } = state;
  while (
    !state.isWaitingToLeave &&
    location &&
    isAccurate(location) &&
    legIndex < pattern.legs.length - 1 &&
    !isTransit(pattern.legs[legIndex]) &&
    metresBetween(location, pattern.legs[legIndex].to) < LEG_DONE_M
  ) {
    legIndex++;
  }
  // If we were already waiting at the stop for this exact bus, don't regress
  // back to a leading walk leg during a 30s replan if GPS drifted or went coarse.
  if (
    !state.isWaitingToLeave &&
    !isRiding &&
    previous &&
    isTransit(previous) &&
    !isTransit(pattern.legs[legIndex])
  ) {
    const sameIdx = pattern.legs.findIndex(
      (leg, idx) => idx >= legIndex && leg.journeyId === previous.journeyId,
    );
    const onlyWalksBefore =
      sameIdx > legIndex &&
      pattern.legs
        .slice(legIndex, sameIdx)
        .every((leg) => !isTransit(leg) && !leg.rented);
    const stillAtOrUnknown =
      !location ||
      !isAccurate(location) ||
      metresBetween(location, previous.from) <= OTHER_BOARD_M;
    if (onlyWalksBefore && stillAtOrUnknown) {
      legIndex = sameIdx;
    }
  }
  const first = pattern.legs[legIndex];
  const sameJourney = previous?.journeyId === first?.journeyId;
  if (!sameJourney) resetProgress();
  const signature = patternSignature(pattern);
  setState({
    plan: pattern,
    legIndex,
    isRiding,
    suggestion: null,
    alternatives: state.alternatives.filter(
      (other) => patternSignature(other) !== signature,
    ),
    bus: sameJourney ? state.bus : null,
    vehicle: sameJourney ? state.vehicle : null,
    busApproach: sameJourney ? state.busApproach : null,
    sightline: sameJourney ? state.sightline : null,
    congestion: sameJourney ? state.congestion : null,
  });
}

/** Gets the sightline of the stop a bus is waited for at, once */
function loadSightline(leg: TripLeg, calls: TripCall[]) {
  const { journeyId, fromPosition } = leg;
  const quayId = leg.from.quayId;
  if (!journeyId || fromPosition === null || !quayId) return null;
  // It's never known where the metro is, so not when it's in sight either
  if (regionOf(journeyId) === "ruter" && leg.mode === "metro") return null;
  const key = sightlineKey(quayId, fromPosition, calls);
  if (!key) return null;
  const known = sightlines.get(key);
  if (known === undefined) {
    sightlines.set(key, "working");
    void getSightline(journeyId, quayId, fromPosition, calls)
      .then((sightline) => sightlines.set(key, sightline))
      // Tried again the next time the stop is waited at
      .catch(() => sightlines.delete(key));
  }
  return known && known !== "working" ? known : null;
}

/** Gets the road a trip follows, decoded once and kept for its whole run */
function loadRoute(journeyId: string): Promise<LatLon[] | null> {
  if (routesByJourney.has(journeyId)) {
    return Promise.resolve(routesByJourney.get(journeyId) ?? null);
  }
  const loading = routeLoads.get(journeyId);
  if (loading) return loading;
  const load = fetchRoute(journeyId)
    .then((encoded) => {
      const route = encoded ? decodePolyline(encoded) : null;
      routesByJourney.set(journeyId, route);
      return route;
    })
    .catch(() => null)
    .finally(() => routeLoads.delete(journeyId));
  routeLoads.set(journeyId, load);
  return load;
}

/** Where the bus is going before it gets to the stop you board at */
function getApproach(
  route: LatLon[] | null,
  calls: TripCall[],
  stopPosition: number,
  bus: VehiclePosition | null,
) {
  if (!route || !bus) return null;
  return getBusApproachPath(route, calls, stopPosition, bus);
}

function isBusInSight(
  sightline: Sightline | null,
  progress: BusProgress,
  bus: VehiclePosition | null,
) {
  const isOnItsWay =
    progress.status === "coming" || progress.status === "approaching";
  if (!sightline || !bus || !isOnItsWay) return false;
  if (progress.stopsAway > sightline.stopsWithin + 1) return false;
  const left = getDistanceToStop(sightline, bus, {
    ageMs: Date.now() - bus.updatedAt.getTime(),
    atStop: bus.atStop,
  });
  return left !== null && left <= sightline.distance;
}

/** Drops the plan, so a new one is found right away, and says why */
function breakPlan(notice: string) {
  alertAbout(notice);
  resetProgress();
  setState({
    plan: null,
    legIndex: 0,
    isRiding: false,
    bus: null,
    vehicle: null,
    busApproach: null,
    sightline: null,
    congestion: null,
    notice,
  });
  needsPlan = true;
  // Another of a flexible stop may be quicker now
  needsRepick = true;
}

/**
 * Fetches or reuses live bus-only corridor congestion for `calls` between
 * `fromPosition` and `toPosition`. Returns null on failure or when clear.
 */
async function getCorridorCongestion(
  journeyId: string,
  calls: TripCall[],
  fromPosition: number,
  toPosition: number,
  now: number,
): Promise<CorridorCongestion | null> {
  if (toPosition <= fromPosition) return null;
  const key = `${journeyId}:${fromPosition}:${toPosition}`;
  if (congestionCache && congestionCache.key === key && now - congestionCache.at < CONGESTION_CACHE_MS) {
    return congestionCache.value.totalExtraMs >= MIN_CONGESTION_MS
      ? congestionCache.value
      : null;
  }
  const upcoming = calls
    .filter(
      (call) =>
        call.position >= fromPosition &&
        call.position <= toPosition &&
        !call.cancelled,
    )
    .sort((a, b) => a.position - b.position);
  if (upcoming.length < 2) return null;

  const quayIds = upcoming.map((call) => call.quayId);
  const quayCalls = await fetchQuayCalls(
    quayIds,
    now - 25 * 60 * 1000,
    30 * 60,
  ).catch(() => null);
  if (!quayCalls) return null;

  // Only when all of its operator's vehicles are known, which for Ruter is
  // just the ones nearby. The rest would look like they'd stopped running.
  const operator = `${codespaceOf(journeyId)}:`;
  const activeJourneyIds =
    regionOf(journeyId) !== "ruter" &&
    activeVehicles?.list.some((v) => v.journeyId.startsWith(operator))
      ? new Set(activeVehicles.list.map((v) => v.journeyId))
      : undefined;
  const value = estimateCorridorCongestion({
    calls,
    fromPosition,
    toPosition,
    ownJourneyId: journeyId,
    quayCalls,
    activeJourneyIds,
    now,
  });
  congestionCache = { key, at: now, value };
  return value.totalExtraMs >= MIN_CONGESTION_MS ? value : null;
}

/**
 * Runs the multi-candidate motion-aware vehicle matcher to detect when the
 * user boarded a bus (planned or different) from ANY state — walking, waiting,
 * falsely riding the wrong bus, or after a broken plan.
 */
async function matchActiveVehicles(
  location: DeviceLocation,
  planned: TripLeg | null,
  currentRidingJourneyId: string | null,
  now: number,
) {
  // It isn't known where the metro is, so a bus driving next to it would look
  // like the one you're on
  const vehicles =
    planned?.mode === "metro"
      ? []
      : await getActiveVehicles(location, planned, now);
  return updateVehicleTracker(vehicleTracker, vehicles, userTrack, now, {
    plannedJourneyId: planned?.journeyId ?? null,
    currentRidingJourneyId,
    fallbackDate: planned?.date ?? todayLocalDate(now),
  });
}

/**
 * Moves on through the plan: walks that are done, the bus you've got on,
 * the stop you've got off at. Also notices a bus that left without you, or
 * another bus you actually boarded (even while on a walk leg or falsely locked
 * onto the planned bus).
 */
async function advance(location: DeviceLocation) {
  const now = Date.now();
  const plan = state.plan;
  const accurate = isAccurate(location, now);
  const motion = analyzeMotion(userTrack, now);

  // Even when plan is null (e.g. right after breakPlan), if you're moving at
  // transit speed, detect which bus you're on so replanning uses its next stop.
  if (!plan) {
    if (!rideOn && accurate && motion.isTransitSpeed) {
      const match = await matchActiveVehicles(location, null, null, now);
      if (state.plan !== null) return;
      for (const candidate of match.candidates.slice(0, 3)) {
        const other = await buildOtherRide(candidate, location, motion, null, now);
        if (state.plan !== null) return;
        if (other) {
          adoptOtherRide(null, other);
          return;
        }
      }
    }
    return;
  }

  let { legIndex } = state;

  while (
    accurate &&
    legIndex < plan.legs.length - 1 &&
    !isTransit(plan.legs[legIndex]) &&
    metresBetween(location, plan.legs[legIndex].to) < LEG_DONE_M
  ) {
    // Record completed walking leg for adaptive walk speed learning using actual walking time
    const finishedLeg = plan.legs[legIndex];
    if (!finishedLeg.rented && state.journey && state.hasSetOff) {
      const walkActivity = state.journey.activities.at(-1);
      const startedWalkAt =
        setOffAt ?? (walkActivity?.kind === "walk" ? walkActivity.start : null);
      if (startedWalkAt !== null) {
        recordWalkSample(finishedLeg.distance, now - startedWalkAt);
      }
    }
    setOffAt = null;
    legIndex++;
  }
  if (legIndex !== state.legIndex) {
    resetProgress();
    setState({
      legIndex,
      bus: null,
      vehicle: null,
      busApproach: null,
      sightline: null,
      congestion: null,
    });
  }
  const leg = plan.legs[legIndex];
  if (!isTransit(leg)) {
    // Moving at bus speed while the plan still thinks we're walking (e.g.
    // boarded from another platform or different stop >40m away)!
    // Skip for rented bikes/scooters unless clearly faster than e-scooter cap.
    const checkWhileWalking =
      accurate &&
      motion.isTransitSpeed &&
      (!leg.rented || motion.speedMps >= 7.5);
    if (checkWhileWalking) {
      const upcomingBus = plan.legs.slice(legIndex + 1).find(isTransit) ?? null;
      const match = await matchActiveVehicles(location, upcomingBus, null, now);
      if (state.plan !== plan || state.legIndex !== legIndex) return;
      for (const candidate of match.candidates.slice(0, 3)) {
        // If we actually boarded the upcoming planned bus early, jump straight to riding it
        if (upcomingBus && candidate.journeyId === upcomingBus.journeyId) {
          const busIdx = plan.legs.indexOf(upcomingBus);
          if (busIdx >= 0) {
            resetProgress();
            vehicle = candidate.vehicle;
            setState({
              legIndex: busIdx,
              isRiding: true,
              bus: null,
              vehicle: candidate.vehicle,
              busApproach: null,
              sightline: null,
              notice: null,
            });
            needsPlan = true;
            return;
          }
        }
        const other = await buildOtherRide(
          candidate,
          location,
          motion,
          upcomingBus,
          now,
        );
        if (state.plan !== plan || state.legIndex !== legIndex) return;
        if (other) {
          adoptOtherRide(upcomingBus, other);
          return;
        }
      }
    }
    await watchBusAhead(plan, legIndex, location);
    return;
  }
  if (!leg.journeyId || !leg.date) return;
  if (leg.fromPosition === null || leg.toPosition === null) return;

  const [calls, bus, route] = await Promise.all([
    fetchTrip(leg.journeyId, leg.date),
    // The stop times are enough without it
    fetchVehicle(leg.journeyId, leg.date).catch(() => null),
    loadRoute(leg.journeyId),
  ]);
  // The plan may have changed in the meantime
  if (state.plan !== plan || state.legIndex !== legIndex) return;
  callsByJourney.set(leg.journeyId, calls);
  noteCalls(leg.journeyId, calls);
  vehicle = bus;

  if (!state.isRiding) {
    const progress = getBusProgress(calls, leg.fromPosition, bus);
    if (!progress) return;
    const checkNow = Date.now();
    warnNoLiveMayHaveLeft(
      leg.line,
      leg.journeyId,
      leg.fromPosition,
      progress,
      checkNow,
    );
    if (accurate && metresBetween(location, leg.from) <= ARRIVED_M) {
      lastAtStop = { journeyId: leg.journeyId, at: checkNow };
    }
    // Far enough from the stop that you may be on a bus (planned or other)
    const leftStop =
      accurate && metresBetween(location, leg.from) > OTHER_BOARD_M;
    const movedFromStop =
      leftStop &&
      ((lastAtStop?.journeyId === leg.journeyId &&
        checkNow - lastAtStop.at < AT_STOP_RECENT_MS) ||
        motion.isTransitSpeed);
    if (progress.status === "cancelled") {
      breakPlan(`Line ${leg.line} is cancelled`);
      return;
    }

    // Run multi-candidate vehicle matcher whenever moving away from stop,
    // moving at transit speed, or planned bus has departed.
    const shouldMatchVehicles =
      accurate &&
      (motion.isTransitSpeed ||
        movedFromStop ||
        (progress.status === "departed" && leftStop));
    const match = shouldMatchVehicles
      ? await matchActiveVehicles(location, leg, null, checkNow)
      : null;
    if (state.plan !== plan || state.legIndex !== legIndex) return;

    // If the vehicle matcher already confirmed a DIFFERENT bus with strong
    // correlation before/at departure, adopt it instead of falsely locking onto
    // the planned bus.
    const confirmedOther =
      match?.best && match.best.journeyId !== leg.journeyId
        ? match.candidates.filter((c) => c.journeyId !== leg.journeyId)
        : [];
    const confirmedPlanned =
      match?.best && match.best.journeyId === leg.journeyId ? match.best : null;

    if (progress.status === "departed") {
      // On it when you've left the stop along with it. Still at the stop,
      // or walking away on foot, it left without you.
      const isBusFresh =
        !!bus && checkNow - bus.updatedAt.getTime() < FRESH_BUS_MS;
      const farFromStop =
        accurate && metresBetween(location, leg.from) > BOARDED_M;
      const nearBus =
        isBusFresh && bus ? metresBetween(location, bus) < ON_BUS_M : null;
      // When bus GPS is missing/stale, require either transit speed or clear
      // progress toward destination (not slow walking) so walking after missing
      // a bus doesn't falsely mark you as riding it.
      const movingTowardDest =
        metresBetween(location, leg.to) <
        metresBetween(leg.from, leg.to) - BOARDED_M / 2;
      const plausibleWithoutGps =
        (motion.isTransitSpeed && movingTowardDest) ||
        (motion.isTransitSpeed && metresBetween(location, leg.from) > 150);

      // If another bus decisively beat the planned bus in the matcher, check it first!
      if (
        confirmedOther.length > 0 &&
        (!nearBus ||
          (bus &&
            confirmedOther[0].medianDistance + 70 <
              metresBetween(location, bus)))
      ) {
        for (const candidate of confirmedOther.slice(0, 3)) {
          const other = await buildOtherRide(
            candidate,
            location,
            motion,
            leg,
            checkNow,
          );
          if (state.plan !== plan || state.legIndex !== legIndex) return;
          if (other) {
            adoptOtherRide(leg, other);
            return;
          }
        }
      }

      const isOnIt =
        !!confirmedPlanned ||
        (farFromStop &&
          (nearBus !== null ? nearBus : plausibleWithoutGps));
      if (isOnIt) {
        unsureTicks = 0;
        departedSeenAt = null;
        setState({
          isRiding: true,
          bus: null,
          vehicle: bus,
          busApproach: null,
          sightline: null,
          notice: null,
        });
        needsPlan = true;
        return;
      }

      if (confirmedOther.length > 0) {
        for (const candidate of confirmedOther.slice(0, 3)) {
          const other = await buildOtherRide(
            candidate,
            location,
            motion,
            leg,
            checkNow,
          );
          if (state.plan !== plan || state.legIndex !== legIndex) return;
          if (other) {
            adoptOtherRide(leg, other);
            return;
          }
        }
      }

      // Counted from when it really left, which is often known some seconds
      // after. Only guessed from the timetable, it's waited for longer.
      departedSeenAt ??= checkNow;
      const departedAt =
        getDepartedAt(calls, leg.fromPosition) ?? departedSeenAt;
      const isSure = progress.noLive
        ? true
        : progress.realtime
          ? ++unsureTicks >= LEFT_SURE_TICKS &&
            checkNow - departedAt >= LEFT_SURE_MS
          : ++unsureTicks >= SURE_TICKS;
      // Give the vehicle tracker a moment to confirm if we're clearly moving on another bus
      const hasPendingOtherMatch =
        motion.isTransitSpeed &&
        Array.from(vehicleTracker.observations.keys()).some(
          (id) => id !== leg.journeyId,
        );
      if (isSure && !hasPendingOtherMatch) {
        breakPlan(`Line ${leg.line} left without you`);
      }
      return;
    }

    // Even BEFORE Entur flips status to "departed":
    // 1) If our matcher confirmed we're moving at transit speed on the PLANNED bus, mark riding!
    if (confirmedPlanned && motion.isTransitSpeed) {
      unsureTicks = 0;
      departedSeenAt = null;
      setState({
        isRiding: true,
        bus: null,
        vehicle: bus ?? confirmedPlanned.vehicle,
        busApproach: null,
        sightline: null,
        notice: null,
      });
      needsPlan = true;
      return;
    }
    // 2) If our matcher confirmed we boarded a DIFFERENT bus, adopt it!
    if (confirmedOther.length > 0 && (movedFromStop || motion.isTransitSpeed)) {
      for (const candidate of confirmedOther.slice(0, 3)) {
        const other = await buildOtherRide(
          candidate,
          location,
          motion,
          leg,
          checkNow,
        );
        if (state.plan !== plan || state.legIndex !== legIndex) return;
        if (other) {
          adoptOtherRide(leg, other);
          return;
        }
      }
    }

    const sightline = loadSightline(leg, calls);
    setState({
      bus: { progress, inSight: isBusInSight(sightline, progress, bus) },
      vehicle: bus,
      busApproach: getApproach(route, calls, leg.fromPosition, bus),
      sightline,
    });
    return;
  }

  // On the bus, on the way to where you get off
  const progress = getBusProgress(calls, leg.toPosition, bus);
  if (!progress) return;
  setState({
    bus: { progress, inSight: false },
    vehicle: bus,
    busApproach: null,
  });

  // Check if we were falsely locked onto the wrong bus! Run vehicle matcher
  // whenever our bus has no GPS, is diverging (>180m), or we're at transit speed
  // with another candidate being tracked.
  const checkNow = Date.now();
  const distToCurrentBus =
    accurate && bus ? metresBetween(location, bus) : null;
  // Without Ruter's position for it, there's nothing to compare others with
  const canVerifyRide = bus !== null || regionAt(location) !== "ruter";
  const shouldVerifyRide =
    accurate &&
    canVerifyRide &&
    (distToCurrentBus === null ||
      distToCurrentBus > 180 ||
      (motion.isTransitSpeed && vehicleTracker.observations.size > 0));
  if (shouldVerifyRide) {
    const match = await matchActiveVehicles(
      location,
      leg,
      leg.journeyId,
      checkNow,
    );
    if (state.plan !== plan || state.legIndex !== legIndex) return;
    const betterBus = shouldSwitchRidingBus(match, leg.journeyId);
    if (betterBus) {
      const other = await buildOtherRide(
        betterBus,
        location,
        motion,
        leg,
        checkNow,
      );
      if (state.plan !== plan || state.legIndex !== legIndex) return;
      if (other) {
        adoptOtherRide(leg, other);
        return;
      }
    }
  }

  // Refresh bus-only corridor congestion ahead on the active ride (cached 30s)
  const currentPos = Math.max(
    progress.lastPassed?.position ?? leg.fromPosition,
    leg.fromPosition,
  );
  if (currentPos < leg.toPosition) {
    const congestion = await getCorridorCongestion(
      leg.journeyId,
      calls,
      currentPos,
      leg.toPosition,
      checkNow,
    );
    if (state.plan !== plan || state.legIndex !== legIndex) return;
    if (congestion !== state.congestion) {
      const prevExtra = state.congestion?.totalExtraMs ?? 0;
      const nextExtra = congestion?.totalExtraMs ?? 0;
      setState({ congestion });
      // Trigger an immediate replan if new significant congestion just appeared
      if (nextExtra >= MIN_CONGESTION_MS && Math.abs(nextExtra - prevExtra) >= 60_000) {
        needsPlan = true;
      }
    }
  } else if (state.congestion !== null) {
    setState({ congestion: null });
  }

  // Proactive alighting reminder 1 stop before getting off
  if (
    getAlertPreferences().alightSoon &&
    progress.stopsAway === 1 &&
    progress.status !== "here" &&
    progress.status !== "departed"
  ) {
    const reminderKey = `alight:${leg.journeyId}:${leg.toPosition}`;
    if (!sentReminders.has(reminderKey)) {
      sentReminders.add(reminderKey);
      alertAbout(
        `Get off next: ${placeName(leg.to)}`,
        `Line ${leg.line} is approaching ${placeName(leg.to)}`,
      );
    }
  }

  const isTerminus = calls.at(-1)?.position === leg.toPosition;

  if (progress.status === "here") {
    alightDepartedAt = null;
    stayedOnTicks = 0;
    // Only exit riding immediately at the terminus, or once user clearly walked
    // away from the stopped bus; otherwise stay in `isRiding` so "stayed on past
    // your stop" still triggers if the bus departs with you still onboard.
    const walkedAwayFromBus =
      accurate &&
      !!bus &&
      metresBetween(location, bus) > ALIGHTED_FROM_BUS_M &&
      metresBetween(location, leg.to) <= LEFT_M &&
      !motion.isTransitSpeed;
    if (isTerminus || walkedAwayFromBus) {
      const isLast = legIndex === plan.legs.length - 1;
      resetProgress();
      setState({
        isRiding: false,
        bus: null,
        vehicle: null,
        busApproach: null,
        congestion: null,
        legIndex: isLast ? legIndex : legIndex + 1,
      });
      needsPlan = true;
    }
    return;
  }

  if (progress.status === "departed") {
    const isLast = legIndex === plan.legs.length - 1;
    alightDepartedAt ??= checkNow;
    const sinceDepartedMs = checkNow - alightDepartedAt;
    const isBusFresh =
      !!bus && checkNow - bus.updatedAt.getTime() < FRESH_BUS_MS;
    const distFromStop = metresBetween(location, leg.to);
    const distFromBus = bus ? metresBetween(location, bus) : null;
    const nearBus =
      isBusFresh && distFromBus !== null ? distFromBus < ON_BUS_M : null;

    // Clearly still on the bus past leg.to: far past the stop AND moving with
    // the bus (near fresh bus GPS or at transit speed), confirmed across 2 ticks
    // or clearly far past (>250m) so a slow walk away doesn't false-trigger.
    const looksStayedOn =
      accurate &&
      distFromStop > LEFT_M &&
      (nearBus === true ||
        motion.isTransitSpeed ||
        (nearBus === null && distFromStop > 250));
    if (looksStayedOn) {
      stayedOnTicks++;
      if (stayedOnTicks >= 2 || distFromStop > 250) {
        // Still on it, so it's planned from the stops it gets to next
        alertAbout(`You stayed on past ${leg.to.name}`);
        alightDepartedAt = null;
        stayedOnTicks = 0;
        setState({
          plan: null,
          vehicle: bus,
          busApproach: null,
          congestion: null,
          notice: `You stayed on past ${leg.to.name}`,
        });
        rideOn = leg;
        needsPlan = true;
        return;
      }
      return;
    }
    stayedOnTicks = 0;

    // Clearly got off at leg.to: don't immediately exit on tick 1 when the bus
    // is only 50-100m past leg.to! Wait until the bus has pulled away from us,
    // or we stayed near leg.to at walking speed for ALIGHT_CONFIRM_MS.
    const busPulledAway =
      accurate &&
      isBusFresh &&
      distFromBus !== null &&
      ((distFromStop <= LEFT_M && distFromBus > ALIGHTED_FROM_BUS_M) ||
        distFromBus > OFF_BUS_M);
    const lingeredAtStop =
      accurate &&
      distFromStop <= LEFT_M &&
      !motion.isTransitSpeed &&
      sinceDepartedMs >= ALIGHT_CONFIRM_MS;
    const timedOut = sinceDepartedMs >= ALIGHT_TIMEOUT_MS;

    if (isTerminus || busPulledAway || lingeredAtStop || timedOut) {
      resetProgress();
      setState({
        isRiding: false,
        bus: null,
        vehicle: null,
        busApproach: null,
        congestion: null,
        legIndex: isLast ? legIndex : legIndex + 1,
      });
      needsPlan = true;
    }
    return;
  } else if (
    accurate &&
    bus &&
    checkNow - bus.updatedAt.getTime() < FRESH_BUS_MS &&
    metresBetween(location, bus) > OFF_BUS_M &&
    !motion.isTransitSpeed
  ) {
    if (++unsureTicks >= SURE_TICKS) breakPlan("You got off early");
  } else {
    unsureTicks = 0;
  }
}

/**
 * While you walk to the stop, the bus you're to take from it is followed so
 * its live position and road to the stop can be shown. When it's soon there,
 * it's watched closely too, so a bus that leaves before you get there, or is
 * cancelled, is noticed right away. Its times also make the plan's guess of
 * whether you make it right.
 */
async function watchBusAhead(
  plan: TripPattern,
  legIndex: number,
  location: DeviceLocation,
) {
  const ahead = plan.legs.slice(legIndex + 1).find(isTransit);
  if (!ahead?.journeyId || !ahead.date || ahead.fromPosition === null) return;
  const msAhead = ahead.start - Date.now();
  if (msAhead > LIVE_BUS_AHEAD_MS) return;
  const isSoon = msAhead <= WATCH_AHEAD_MS;
  const fetchKey = `${ahead.journeyId}/${ahead.fromPosition}`;
  if (
    !isSoon &&
    farBusFetch?.key === fetchKey &&
    Date.now() - farBusFetch.at < FAR_BUS_REFRESH_MS
  ) {
    return;
  }
  if (!isSoon) farBusFetch = { key: fetchKey, at: Date.now() };
  const [calls, bus, route] = await Promise.all([
    fetchTrip(ahead.journeyId, ahead.date),
    // Its position says when it's at the stop before yours, before the
    // stop times do
    fetchVehicle(ahead.journeyId, ahead.date).catch(() => null),
    loadRoute(ahead.journeyId),
  ]);
  // The plan may have changed in the meantime
  if (state.plan !== plan || state.legIndex !== legIndex) return;
  callsByJourney.set(ahead.journeyId, calls);
  noteCalls(ahead.journeyId, calls);
  const progress = getBusProgress(calls, ahead.fromPosition, bus);
  if (!progress) return;
  warnNoLiveMayHaveLeft(
    ahead.line,
    ahead.journeyId,
    ahead.fromPosition,
    progress,
  );
  // Also while walking, the Lock Screen can show where the bus is, and
  // whether it can already be seen from the stop.
  const sightline = loadSightline(ahead, calls);
  setState({
    bus: { progress, inSight: isBusInSight(sightline, progress, bus) },
    vehicle: bus,
    busApproach: getApproach(route, calls, ahead.fromPosition, bus),
    sightline,
  });
  if (progress?.status === "cancelled") {
    breakPlan(`Line ${ahead.line} is cancelled`);
    return;
  }
  if (!isSoon) {
    unsureTicks = 0;
    return;
  }
  // A bus without live data only counts as gone after its grace period.
  // Close to the stop you may have got on as the GPS is behind, which is
  // seen once you're at it.
  if (
    progress?.status !== "departed" ||
    metresBetween(location, ahead.from) < BOARDED_M
  ) {
    unsureTicks = 0;
    return;
  }
  if (++unsureTicks >= LEFT_SURE_TICKS) {
    breakPlan(`Line ${ahead.line} left before you got to ${ahead.from.name}`);
  }
}

/**
 * Every vehicle out from who runs the buses here and who runs `leg`, reused
 * for a few seconds. Of Ruter's, it's only the ones nearby, and the one of
 * `leg`. Never caches transient errors as [].
 */
async function getActiveVehicles(
  location: Coordinates,
  leg: TripLeg | null,
  now: number,
) {
  const journeyId = leg?.journeyId ?? null;
  const own =
    leg && journeyId
      ? {
          journeyId,
          date: leg.date ?? todayLocalDate(now),
          line: leg.line,
          lineRef: leg.lineRef,
          look: legLook(leg),
        }
      : null;
  const spaces = [
    ...new Set([
      codespaceAt(location),
      ...(journeyId ? [codespaceOf(journeyId)] : []),
    ]),
  ];
  const key = `${spaces.join()}/${journeyId}`;
  if (
    activeVehicles &&
    activeVehicles.key === key &&
    now - activeVehicles.at < OTHER_VEHICLES_MS
  ) {
    return activeVehicles.list;
  }
  try {
    const lists = await Promise.all(
      spaces.map((space) =>
        (regionOf(space) === "ruter"
          ? fetchRuterVehiclesNear(location, own)
          : fetchActiveVehicles(space)
        ).catch(() => null),
      ),
    );
    const merged = lists.flatMap((list) => list ?? []);
    if (merged.length > 0 || lists.some((list) => list !== null)) {
      activeVehicles = { at: now, key, list: merged };
      return merged;
    }
  } catch {
    // Fall through to cached list below
  }
  return activeVehicles?.list ?? [];
}

/**
 * Finds the most plausible boarding stop on another bus trip:
 * 1) Planned quay/stop if within 150m,
 * 2) Stop near where the user's motion started (covers boarding at a different stop),
 * 3) Stop the bus most recently passed (fallback when already mid-ride).
 */
function findBoardingCall(
  calls: TripCall[],
  plannedFrom: TripLeg["from"] | null,
  motionOrigin: Coordinates | null,
  vehiclePos: number,
  now: number,
): TripCall | null {
  if (calls.length < 2) return null;
  const departureTime = (call: TripCall) =>
    (call.actualDeparture ?? call.expectedDeparture).getTime();
  const closestInTime = (list: TripCall[]) =>
    list.reduce((best, call) =>
      Math.abs(departureTime(call) - now) < Math.abs(departureTime(best) - now)
        ? call
        : best,
    );

  const validBeforeLast = calls.slice(0, -1);

  if (plannedFrom?.quayId) {
    const exact = validBeforeLast.filter(
      (call) => call.quayId === plannedFrom.quayId,
    );
    if (exact.length > 0) return closestInTime(exact);
  }

  const anchors = [plannedFrom, motionOrigin].filter(
    (pt): pt is Coordinates => pt !== null,
  );
  for (const anchor of anchors) {
    let best: { call: TripCall; distance: number } | null = null;
    for (const call of validBeforeLast) {
      if (call.latitude === null || call.longitude === null) continue;
      const distance = metresBetween(anchor, {
        latitude: call.latitude,
        longitude: call.longitude,
      });
      if (distance > 250) continue;
      if (!best || distance < best.distance) best = { call, distance };
    }
    if (best) return best.call;
  }

  // Fallback: the stop the vehicle most recently passed (or is at)
  if (vehiclePos >= 0) {
    const atOrBefore = validBeforeLast
      .filter((call) => call.position <= vehiclePos)
      .at(-1);
    if (atOrBefore) return atOrBefore;
  }
  return validBeforeLast[0] ?? null;
}

interface OtherRide {
  leg: TripLeg;
  vehicle: ActiveVehicle;
  calls: TripCall[];
}

/** Builds an `OtherRide` from a confirmed vehicle matcher candidate or manual pick */
async function buildOtherRide(
  candidate: Pick<VehicleCandidate, "journeyId" | "date" | "vehicle">,
  location: Coordinates,
  motion: ReturnType<typeof analyzeMotion>,
  planned: TripLeg | null,
  now: number,
): Promise<OtherRide | null> {
  const { vehicle: bus } = candidate;
  const date = candidate.date || todayLocalDate(now);

  let info = otherCalls.get(bus.journeyId);
  if (info === undefined) {
    info = await fetchTripInfo(bus.journeyId, date).catch(() => null);
    if (otherCalls.size > 20) otherCalls.clear();
    // Only cache non-null responses so transient network failures can retry
    if (info) otherCalls.set(bus.journeyId, info);
  }
  if (!info || info.calls.length < 2) return null;

  const { calls } = info;
  const resolvedPos = resolveVehicleStopPosition(calls, bus);
  const last = calls.at(-1);
  if (!last) return null;
  // Already at or past the terminus
  if (resolvedPos >= last.position) return null;

  const boarding = findBoardingCall(
    calls,
    planned?.from ?? null,
    motion.origin ?? location,
    resolvedPos,
    now,
  );
  if (!boarding) return null;
  // Tolerate 1-stop monitoredCall lag right after departure
  if (resolvedPos >= 0 && resolvedPos < boarding.position - 1) return null;

  const departedAt = (
    boarding.actualDeparture ?? boarding.expectedDeparture
  ).getTime();

  return {
    vehicle: bus,
    calls,
    leg: {
      mode: info.mode,
      rented: false,
      network: null,
      from: {
        name: boarding.name,
        latitude: boarding.latitude ?? location.latitude,
        longitude: boarding.longitude ?? location.longitude,
        quayId: boarding.quayId,
        platform: boarding.platform,
      },
      to: {
        name: last.name,
        latitude: last.latitude ?? planned?.to.latitude ?? location.latitude,
        longitude: last.longitude ?? planned?.to.longitude ?? location.longitude,
        quayId: last.quayId,
        platform: last.platform,
      },
      start: departedAt,
      end: last.expectedArrival.getTime(),
      realtime: boarding.realtime,
      distance: 0,
      line: info.line,
      lineRef: info.lineRef,
      look: info.look,
      headsign: last.name,
      journeyId: bus.journeyId,
      date,
      fromPosition: boarding.position,
      toPosition: last.position,
      geometry: null,
      stops: calls
        .filter(
          (call) =>
            call.position > boarding.position &&
            call.position < last.position &&
            call.latitude !== null &&
            call.longitude !== null,
        )
        .map((call) => ({
          name: call.name,
          latitude: call.latitude ?? location.latitude,
          longitude: call.longitude ?? location.longitude,
        })),
    },
  };
}

/** Carries on from the bus you actually got on, instead of the planned one */
function adoptOtherRide(planned: TripLeg | null, other: OtherRide) {
  const { leg } = other;
  const notice = !planned?.line
    ? `Riding line ${leg.line}`
    : leg.line === planned.line
      ? `You’re on another line ${leg.line} bus`
      : `You’re on line ${leg.line} instead of ${planned.line}`;
  if (!leg.journeyId) return;
  callsByJourney.set(leg.journeyId, other.calls);
  rideOn = leg;
  resetProgress();
  resetVehicleTracker(vehicleTracker);
  vehicle = other.vehicle;
  setState({
    plan: null,
    legIndex: 0,
    isRiding: true,
    bus: null,
    vehicle: other.vehicle,
    busApproach: null,
    sightline: null,
    congestion: null,
    suggestion: null,
    alternatives: [],
    notice,
    error: null,
  });
  alertAbout(notice);
  needsPlan = true;
}

/**
 * With when the next bus of `pattern` from leg `from` on is likely to leave,
 * when it's earlier than it shows. Not for a bus you're on.
 */
function withLikely(pattern: TripPattern, from = 0): TripPattern {
  const index = pattern.legs.findIndex((leg, i) => i >= from && isTransit(leg));
  if (index < 0) return pattern;
  const leg = pattern.legs[index];
  const likely = getLikelyDeparture(leg);
  if (!likely && !leg.likely) return pattern;
  const legs = [...pattern.legs];
  legs[index] = { ...leg, likely };
  return { ...pattern, legs };
}

/** What a bus of a route is known by, to find its history */
export const legKey = (leg: TripLeg) => `${leg.journeyId}:${leg.from.quayId}`;

/** The route history said was a better bet, and turned down */
let historyDismissed: string | null = null;

/**
 * What past delays say about the route and the other ways, and whether
 * one of them is a better bet. Only before you're on the first bus, as it's
 * too late after.
 */
async function updateHistory(
  journey: Journey,
  candidates: TripPattern[],
  isLastPart: boolean,
) {
  const plan = state.plan;
  if (!plan) return;
  const routes = [plan, ...state.alternatives, ...candidates];
  const dayKind = dayKindOf(plan.start);
  await loadHistory(historyPairs(routes), dayKind);
  if (state.plan !== plan || state.journey?.id !== journey.id) return;
  const lookup = historyLookup(dayKind);
  const deadline = isLastPart ? (journey.arriveBy ?? null) : null;
  const outlooks: Record<string, RouteOutlook> = {};
  const legHistory: Record<string, LegHistory> = {};
  for (const route of [plan, ...state.alternatives]) {
    const outlook = getOutlook(route, lookup, deadline);
    if (!outlook) continue;
    outlooks[patternSignature(route)] = outlook;
    for (const item of outlook.legs) {
      legHistory[legKey(route.legs[item.index])] = item;
    }
  }
  const firstBus = plan.legs.findIndex(isTransit);
  const beforeBus =
    !state.isRiding && firstBus >= 0 && state.legIndex <= firstBus;
  const suggestion = beforeBus
    ? suggestFromHistory(plan, candidates, lookup, deadline)
    : null;
  // A tight way is only shown when past days say it's usually quick enough
  // to be worth running for: no slower than the route picked, and usually
  // close to its own timetable
  const chosenUsual =
    outlooks[patternSignature(plan)]?.arrival?.usual ?? plan.end;
  const alternatives = state.alternatives.filter((route) => {
    if (!route.legs.some((leg) => leg.tightMs)) return true;
    const outlook = outlooks[patternSignature(route)];
    if (!outlook?.arrival) return true;
    return (
      outlook.arrival.usual <= chosenUsual + 60_000 &&
      outlook.arrival.usual <= route.end + 2 * 60_000
    );
  });
  setState({
    outlooks,
    legHistory,
    alternatives,
    historySuggestion:
      suggestion && patternSignature(suggestion.pattern) !== historyDismissed
        ? suggestion
        : null,
  });
}

/** A route for one of the parts after the next place, kept for a while */
function findLaterPattern(
  journey: Journey,
  from: Place,
  to: Place,
  when: number,
  arriveBy: boolean,
  walkSpeed: number,
) {
  const key = `${from.latitude},${from.longitude}>${to.latitude},${to.longitude}@${Math.round(when / 60000)}/${journey.useRentals}/${walkSpeed}/${!!journey.preferTransit}/${arriveBy ? "arrive" : "leave"}`;
  const known = laterCache.get(key);
  if (known !== undefined) return Promise.resolve(known);
  return planTrip(from, to, when, journey.useRentals, {
    walkSpeed,
    arriveBy,
    preferTransit: journey.preferTransit,
  })
    .then((patterns) => patterns[0] ?? null)
    .catch(() => null)
    .then((pattern) => {
      if (laterCache.size > 50) laterCache.clear();
      laterCache.set(key, pattern);
      return pattern;
    });
}

/** The routes for the parts after the next place, one after the other */
async function planLater(
  journey: Journey,
  target: ReturnType<typeof getTarget>,
  arriveAt: number,
) {
  const later: LaterPart[] = [];
  let from = target.place;
  let time = arriveAt;
  const walkSpeed = getWalkSpeed();
  for (const [index, to] of target.after.entries()) {
    const minutes = target.afterMinutes[index] ?? 0;
    time += minutes * 60 * 1000;
    const pattern = await findLaterPattern(
      journey,
      from,
      to,
      time,
      false,
      walkSpeed,
    );
    later.push({
      from,
      to,
      minutes,
      stopoverId: target.afterIds[index] ?? null,
      pattern,
    });
    if (pattern) time = pattern.end;
    from = to;
  }
  return { later, arrival: time };
}

/**
 * The parts after the next place, planned from the destination backwards so
 * the last one gets there by `arriveBy`. Travel time is part of the chain,
 * unlike subtracting only the stays from the deadline.
 */
async function planLaterByArrival(
  journey: Journey,
  target: ReturnType<typeof getTarget>,
  arriveBy: number,
): Promise<ArrivalChain> {
  const anchors: ChainAnchor[] = [target.place, ...target.after].map(
    (place, index) => ({
      place,
      minutes: target.afterMinutes[index] ?? 0,
      stopoverId: target.afterIds[index] ?? null,
    }),
  );
  const walkSpeed = getWalkSpeed();
  return planChainByArrival(anchors, arriveBy, (from, to, when) =>
    findLaterPattern(journey, from, to, when, true, walkSpeed),
  );
}

/**
 * Improves bus-to-bus transfers in `candidates` by preferring a downstream
 * shared quay (e.g. Nidarosdomen) over a big split-platform intersection
 * (e.g. Prinsens/Kongens, Studentersamfundet, Lerkendal) when competing
 * onward buses leave from different platforms within a few minutes and
 * converge at the same stop.
 */
async function optimizeCommonStopTransfers(
  candidates: TripPattern[],
  destination: Place,
  walkSpeed: number,
  now: number,
): Promise<TripPattern[]> {
  // Only inspect the top few patterns with bus-to-bus transfers to keep replanning fast
  const transferIndices = candidates
    .map((pattern, index) => ({ index, pairs: findTransferPairs(pattern) }))
    .filter(({ pairs }) => pairs.length > 0)
    .slice(0, 3);
  if (transferIndices.length === 0) return candidates;

  const updated = [...candidates];
  const fetchCallsIfMissing = async (leg: TripLeg) => {
    if (!leg.journeyId || !leg.date) return;
    if (callsByJourney.has(leg.journeyId)) return;
    const calls = await fetchTrip(leg.journeyId, leg.date).catch(() => null);
    if (calls) callsByJourney.set(leg.journeyId, calls);
  };

  for (const { index, pairs } of transferIndices) {
    let pattern = updated[index];
    // Optimize the first transfer pair (the one the user acts on next)
    const pair = pairs[0];
    if (!pair) continue;
    const legA = pattern.legs[pair.firstIndex];
    const legB = pattern.legs[pair.secondIndex];
    if (!legA?.journeyId || !legB?.journeyId) continue;

    // Look for competing onward buses in `candidates`, plus query the transfer
    // hub coordinates (cached 2 min) so buses leaving from opposite sides of an
    // intersection (e.g. Kongens gate vs Prinsens gate) are always considered.
    let pool = candidates;
    const hubKey = `${legA.to.quayId ?? `${legA.to.latitude.toFixed(4)},${legA.to.longitude.toFixed(4)}`}>\
${destination.latitude.toFixed(4)},${destination.longitude.toFixed(4)}@${Math.round(legA.end / 120_000)}`;
    const cachedHub = hubOnwardsCache.get(hubKey);
    let hubPatterns: TripPattern[];
    if (cachedHub && now - cachedHub.at < HUB_ONWARDS_CACHE_MS) {
      hubPatterns = cachedHub.patterns;
    } else {
      hubPatterns = await planTrip(
        { latitude: legA.to.latitude, longitude: legA.to.longitude },
        destination,
        legA.end,
        false,
        { walkSpeed },
      ).catch(() => []);
      if (hubOnwardsCache.size > 30) hubOnwardsCache.clear();
      hubOnwardsCache.set(hubKey, { at: now, patterns: hubPatterns });
    }
    if (hubPatterns.length > 0) {
      pool = [...candidates, ...hubPatterns];
    }

    const competing = findCompetingOnwardBuses(pattern, legA, legB, pool).slice(
      0,
      4,
    );

    // Ensure stop calls are loaded for legA, legB, and competing onward buses
    await Promise.all([
      fetchCallsIfMissing(legA),
      fetchCallsIfMissing(legB),
      ...competing.map(({ leg }) => fetchCallsIfMissing(leg)),
    ]);

    pattern = optimizeTransferInPattern({
      pattern,
      firstIndex: pair.firstIndex,
      secondIndex: pair.secondIndex,
      walkMetres: pair.walkMetres,
      competing,
      callsByJourney,
    });
    updated[index] = pattern;
  }

  return updated;
}

/**
 * Looks for the best route from where you are now, or from the next stop of
 * the bus you're on. The same route as before is kept up to date. A better
 * one is suggested. Without a route that still works, the best one is taken.
 */
async function replan() {
  if (isReplanning) return;
  const { journey, location } = state;
  if (!journey || journey.arrivedAt !== null) return;
  isReplanning = true;
  needsPlan = false;
  lastPlannedAt = Date.now();
  const now = Date.now();
  const target = getTarget(journey);
  const plan = state.plan;
  const scheduleKey = scheduleKeyOf(journey.schedule);
  const wasWaiting = state.isWaitingToLeave;
  const ride = rideOn ?? (state.isRiding ? plan?.legs[state.legIndex] : null);
  const walkSpeed = getWalkSpeed();

  // Where it's planned from, and when
  let origin: TripOrigin;
  let when = now;
  let arriveBy = false;
  /** The arrive-by time to plan the parts after the next place back from */
  let arriveByTime: number | null = null;
  let next: ReturnType<typeof getNextStop> = null;
  let rideCalls: TripCall[] | null = null;
  if (target.staying) {
    origin = target.staying.place;
    when = Math.max(now, stayingUntil(target.staying));
  } else if (ride?.journeyId) {
    rideCalls = callsByJourney.get(ride.journeyId) ?? null;
    next = rideCalls ? getNextStop(ride, rideCalls, vehicle, now) : null;
    if (!next) {
      // At the end of the line, or before its stops are known
      if (!location) {
        isReplanning = false;
        return;
      }
      origin = location;
    } else {
      origin = { quayId: next.call.quayId };
      // A little before it's there, so that staying on it is found too
      when = next.time - RIDE_MARGIN_MS;
    }
  } else if (location) {
    origin = location;
    if (journey.schedule && state.isWaitingToLeave) {
      if (journey.schedule.mode === "leaveAt" && journey.schedule.time > now) {
        when = journey.schedule.time;
      } else if (
        journey.schedule.mode === "arriveBy" &&
        journey.schedule.time > now
      ) {
        arriveByTime = journey.schedule.time;
        when = arriveByTime;
        arriveBy = target.after.length === 0;
      }
    }
  } else {
    isReplanning = false;
    return;
  }

  setState({ isPlanning: true });
  try {
    // With stops on the way, the parts after the next one are planned from
    // the destination backwards. That gives the time to be at the next stop
    // by, which is what the first part then has to arrive by.
    let chain: ArrivalChain | null = null;
    if (arriveByTime !== null && target.after.length > 0) {
      chain = await planLaterByArrival(journey, target, arriveByTime);
      if (chain.requiredAt !== null && chain.requiredAt > now) {
        when = chain.requiredAt;
      } else {
        // No way to get there in time: plan from now, and show how late it is
        when = now;
        arriveBy = false;
        chain = null;
      }
    }
    // Found alongside the route itself, so a too-tight bus is known before
    // the other ways are picked
    const tightPromise =
      !ride && !arriveBy && !state.isWaitingToLeave
        ? planTightTrips(origin, target.place, when, walkSpeed, {
            preferTransit: journey.preferTransit,
            benchmarkEnd: plan?.end ?? null,
          }).catch(() => [] as TripPattern[])
        : Promise.resolve([] as TripPattern[]);
    let candidates = await planTrip(
      origin,
      target.place,
      when,
      journey.useRentals,
      { walkSpeed, arriveBy, preferTransit: journey.preferTransit },
    );
    if (!ride) {
      // What the next buses show now, to learn how late they really are
      noteLegs(candidates.flatMap((c) => c.legs.find(isTransit) ?? []));
      candidates = candidates.map(withLikely);
    }
    void settleDelays().catch(() => {});

    // Live bus-only corridor congestion: measure whether buses ahead on this
    // corridor are actually stuck (respecting dedicated bus lanes).
    let rideCongestion: CorridorCongestion | null = null;
    if (ride && next) {
      const stop = next;
      candidates = candidates
        // Not the buses that leave the stop before yours gets there
        .filter((pattern) => {
          const first = pattern.legs.find(isTransit);
          return (
            !first ||
            first.journeyId === ride.journeyId ||
            first.start >= stop.time
          );
        })
        // Shift non-staying legs that started during the 30s RIDE_MARGIN_MS back to stop.time
        .map((pattern) => {
          const firstLeg = pattern.legs[0];
          const staysOnRide =
            firstLeg?.journeyId === ride.journeyId ||
            (firstLeg &&
              !isTransit(firstLeg) &&
              !firstLeg.rented &&
              firstLeg.distance <= 60 &&
              pattern.legs[1]?.journeyId === ride.journeyId);
          if (staysOnRide || pattern.start >= stop.time) {
            return withRide(ride, pattern, stop, rideCalls);
          }
          const delta = stop.time - pattern.start;
          const shifted: TripPattern = {
            ...pattern,
            start: pattern.start + delta,
            end: pattern.end + delta,
            legs: pattern.legs.map((l) =>
              isTransit(l) ? l : { ...l, start: l.start + delta, end: l.end + delta },
            ),
          };
          return withRide(ride, shifted, stop, rideCalls);
        });

      // Measure bus-only congestion from `stop` onward up to the furthest stop
      // any candidate rides this bus to.
      if (ride.journeyId && rideCalls) {
        const furthestTo = Math.max(
          ride.toPosition ?? stop.call.position,
          ...candidates.map((c) =>
            c.legs[0]?.journeyId === ride.journeyId
              ? (c.legs[0].toPosition ?? stop.call.position)
              : stop.call.position,
          ),
        );
        if (furthestTo > stop.call.position) {
          rideCongestion = await getCorridorCongestion(
            ride.journeyId,
            rideCalls,
            stop.call.position,
            furthestTo,
            now,
          );
        }
        // When bus traffic ahead is significantly congested, always also evaluate
        // getting off at the next stop and walking (even if preferTransit is on
        // or Entur didn't include a walk-off pattern because it assumed normal bus speed).
        if (
          rideCongestion &&
          rideCongestion.totalExtraMs >= MIN_CONGESTION_MS &&
          stop.call.latitude !== null &&
          stop.call.longitude !== null &&
          metresBetween(
            { latitude: stop.call.latitude, longitude: stop.call.longitude },
            target.place,
          ) <= WALK_OFF_MAX_M
        ) {
          const hasWalkOff = candidates.some(
            (c) =>
              c.legs[0]?.journeyId === ride.journeyId &&
              c.legs[0]?.toPosition === stop.call.position &&
              c.legs.slice(1).every((l) => !isTransit(l)),
          );
          if (!hasWalkOff) {
            const walkPattern = await planWalk(
              { quayId: stop.call.quayId },
              target.place,
              stop.time,
              walkSpeed,
            );
            if (walkPattern) {
              candidates.push(withRide(ride, walkPattern, stop, rideCalls));
            }
          }
        }
        if (rideCongestion && rideCongestion.totalExtraMs >= MIN_CONGESTION_MS) {
          candidates = candidates
            .map((c) =>
              applyCongestionToPattern(c, ride.journeyId!, rideCongestion),
            )
            .sort((a, b) => a.end - b.end);
        }
      }
    } else if (!ride && !state.isWaitingToLeave && !target.staying) {
      // Pre-boarding: also check bus-only congestion on the active/upcoming bus leg
      const plannedBus = plan?.legs.slice(state.legIndex).find(isTransit);
      if (
        plannedBus?.journeyId &&
        plannedBus.fromPosition !== null &&
        plannedBus.toPosition !== null
      ) {
        const busCalls = callsByJourney.get(plannedBus.journeyId);
        if (busCalls) {
          rideCongestion = await getCorridorCongestion(
            plannedBus.journeyId,
            busCalls,
            plannedBus.fromPosition,
            plannedBus.toPosition,
            now,
          );
          if (rideCongestion && rideCongestion.totalExtraMs >= MIN_CONGESTION_MS) {
            candidates = candidates
              .map((c) =>
                applyCongestionToPattern(
                  c,
                  plannedBus.journeyId!,
                  rideCongestion,
                ),
              )
              .sort((a, b) => a.end - b.end);
          }
        }
      }
    }

    // Prefer shared downstream transfer stops (e.g. Nidarosdomen) over split
    // multi-platform intersections (e.g. Prinsens/Kongens) when competing
    // onward buses converge at the same quay.
    candidates = await optimizeCommonStopTransfers(
      candidates,
      target.place,
      walkSpeed,
      now,
    );

    // Things may have changed while it was fetched, like another place
    // picked for a flexible stop, or the user changing "Leave at" / "Arrive by"
    const nextPlace = state.journey ? getTarget(state.journey).place : null;
    if (
      state.journey?.id !== journey.id ||
      state.plan !== plan ||
      scheduleKeyOf(state.journey?.schedule) !== scheduleKey ||
      state.isWaitingToLeave !== wasWaiting ||
      nextPlace?.latitude !== target.place.latitude ||
      nextPlace?.longitude !== target.place.longitude
    ) {
      needsPlan = true;
      return;
    }
    if (rideCongestion !== null || (!state.isRiding && state.congestion !== null)) {
      setState({ congestion: rideCongestion });
    }
    // A tight way only counts when it isn't already one of the routes, and
    // when it's at least about as quick as the one picked
    const benchmarkEnd = plan?.end ?? candidates[0]?.end ?? null;
    const tight = (await tightPromise).filter((pattern) => {
      if (benchmarkEnd !== null && pattern.end > benchmarkEnd + TIGHT_SLOW_MS) {
        return false;
      }
      return !candidates.some(
        (other) => routeKey(other) === routeKey(pattern),
      );
    });
    const best = candidates[0];
    const isRiding = !!ride && !!next;

    // Update waiting-to-leave status for scheduled trips. Keep `journey.schedule`
    // intact so the "Arrive by" / "Leave at" picker doesn't snap back to "Leave now"
    // if the default or chosen time requires leaving immediately.
    if (journey.schedule && state.isWaitingToLeave && best) {
      if ((getLeaveBy(best)?.time ?? best.start) <= now + 60_000) {
        setState({ isWaitingToLeave: false });
      }
    }
    plannedScheduleKey = scheduleKey;

    let current: TripPattern | null = null;
    let broken: string | null = null;
    if (plan && state.isWaitingToLeave) {
      // The route picked is kept while waiting to leave, while it's there
      const signature = patternSignature(plan);
      current =
        candidates.find((c) => patternSignature(c) === signature) ?? null;
    } else if (plan && !rideOn) {
      const congestedJourneyId =
        ride?.journeyId ??
        plan.legs.slice(state.legIndex).find(isTransit)?.journeyId ??
        null;
      const estimate = estimatePlan(
        plan,
        target.staying ? 0 : state.legIndex,
        state.isRiding,
        target.staying ? null : location,
        target.staying ? when : now,
        (leg) => {
          const calls = leg.journeyId
            ? callsByJourney.get(leg.journeyId)
            : null;
          const live = calls ? getLiveTimes(leg, calls) : null;
          if (!live) return null;
          const extra =
            rideCongestion &&
            leg.journeyId === congestedJourneyId &&
            leg.toPosition !== null
              ? (rideCongestion.extraByPosition[leg.toPosition] ?? 0)
              : 0;
          return extra >= MIN_CONGESTION_MS
            ? { ...live, extraDelayMs: extra }
            : live;
        },
      );
      broken = estimate.broken;
      const signature = patternSignature(estimate.pattern);
      // Found again, with fresher times than the ones worked out here
      current =
        candidates.find((c) => patternSignature(c) === signature) ??
        (broken ? null : withLikely(estimate.pattern));
    }
    rideOn = null;

    if (!current) {
      if (best) {
        if (broken) alertAbout(broken);
        noteSwitch(best, broken ?? state.notice ?? switchReason);
        switchReason = null;
        adopt(best, isRiding);
        setState({ notice: broken ?? state.notice, error: null });
      } else {
        // Keep following the bus you're on while no new route is found
        rideOn = ride ?? null;
        setState({
          plan: null,
          isRiding: !!ride,
          error: `No route to ${target.place.name} right now`,
        });
      }
    } else {
      const signature = patternSignature(current);
      adopt(current, state.isRiding);
      const savesMs = best ? current.end - best.end : 0;
      const bestSignature = best ? patternSignature(best) : null;
      const suggestionReason = formatCongestionNote(rideCongestion);
      setState({
        error: null,
        suggestion:
          best &&
          !state.isWaitingToLeave &&
          bestSignature !== signature &&
          bestSignature !== dismissed &&
          savesMs >= SUGGEST_MS
            ? { pattern: best, savesMs, reason: suggestionReason }
            : null,
      });
    }

    const chosen = state.plan;
    const chosenSignature = chosen ? patternSignature(chosen) : null;
    setState({
      alternatives: chosen
        ? pickAlternatives(
            chosen,
            [...candidates, ...tight].filter(
              (other) => patternSignature(other) !== chosenSignature,
            ),
          )
        : [],
    });

    void updateHistory(journey, candidates, target.after.length === 0);

    const arriveAt = state.plan?.end ?? when;
    // The chain found backwards only holds when the first part still gets
    // to the next place by the time it has to leave
    const chained =
      chain &&
      state.plan &&
      chain.requiredAt !== null &&
      state.plan.end <= chain.requiredAt
        ? chain
        : null;
    const { later, arrival } = chained
      ? { later: chained.later, arrival: chained.arrival ?? arriveAt }
      : await planLater(journey, target, arriveAt);
    if (state.journey?.id === journey.id) {
      setState({ later, arrival: state.plan ? arrival : null });
      // The first whole route, to compare with at the end
      const first = state.plan;
      if (
        !state.journey.baseline &&
        !state.isWaitingToLeave &&
        first &&
        later.every((part) => part.pattern)
      ) {
        updateJourney({
          baseline: {
            madeAt: Date.now(),
            arrival,
            parts: [
              {
                pattern: first,
                stayAt: null,
                stayMinutes: 0,
                // Found while you were at a stop on the way, it starts when
                // you leave it
                stopoverId: getTarget(state.journey).staying?.id ?? null,
              },
              ...later.flatMap((part) =>
                part.pattern
                  ? [
                      {
                        pattern: part.pattern,
                        stayAt: part.from.name,
                        stayMinutes: part.minutes,
                        stopoverId: part.stopoverId,
                      },
                    ]
                  : [],
              ),
            ],
          },
        });
      }
    }
  } catch (error) {
    if (state.journey?.id === journey.id) {
      setState({
        error: state.plan
          ? null
          : error instanceof Error
            ? error.message
            : "Couldn't find a route",
      });
    }
  } finally {
    isReplanning = false;
    setState({ isPlanning: false });
    if (needsPlan && state.journey?.arrivedAt === null) {
      setTimeout(() => {
        if (needsPlan && !isReplanning && state.journey?.arrivedAt === null) {
          void replan().then(() => updateStep());
        }
      }, 0);
    }
  }
}

async function fetchBaselineAndBuildReport(arrived: Journey) {
  const legs = (arrived.baseline?.parts ?? [])
    .flatMap((part) => part.pattern.legs)
    .filter(isTransit);
  await Promise.all(
    legs.map(async (leg) => {
      if (!leg.journeyId || !leg.date) return;
      const calls = await fetchTrip(leg.journeyId, leg.date).catch(() => null);
      if (calls) callsByJourney.set(leg.journeyId, calls);
    }),
  );
  const last = arrived.activities.at(-1);
  const arrivedAt = arrived.arrivedAt ?? Date.now();
  return buildReport({
    destination: arrived.destination.name,
    startedAt: arrived.startedAt,
    arrivedAt,
    baseline: arrived.baseline,
    // What was being done lasted until you got there
    activities: last
      ? [...arrived.activities.slice(0, -1), { ...last, end: arrivedAt }]
      : [],
    changes: arrived.changes,
    getCalls: (leg) =>
      (leg.journeyId ? callsByJourney.get(leg.journeyId) : null) ?? null,
    getStay: (id) => {
      const stopover = arrived.stopovers.find((other) => other.id === id);
      return stopover
        ? { arrivedAt: stopover.arrivedAt, leftAt: stopover.leftAt ?? null }
        : null;
    },
  });
}

async function finish(reached: Journey) {
  // With what was done up to the last check
  const journey = state.journey?.id === reached.id ? state.journey : reached;
  const arrived: Journey = {
    ...journey,
    arrivedAt: Date.now(),
    schedule: null,
  };
  setState({
    journey: arrived,
    plan: null,
    suggestion: null,
    alternatives: [],
    bus: null,
    vehicle: null,
    busApproach: null,
    sightline: null,
    isRiding: false,
    isWaitingToLeave: false,
    later: [],
    isBuildingReport: true,
  });
  void saveJourney(null);
  // Immediately update StepCard so it shows "You're at ..." instead of stale step
  await updateStep();
  if (state.step) void watchTrip.end(toWatchState(state.step, arrived));

  const report = await fetchBaselineAndBuildReport(arrived);
  setState({ report, isBuildingReport: false });
  void AsyncStorage.setItem(
    LAST_JOURNEY_KEY,
    JSON.stringify({ journey: arrived, report }),
  ).catch(() => {});
  addJourneyHistory(arrived, report);

  await updateStep();
  if (state.step && state.journey?.id === journey.id) {
    void watchTrip.end({
      ...toWatchState(state.step, arrived),
      detail: report.short,
    });
  }
  if (BusLiveActivity && state.step) {
    await BusLiveActivity.endJourney(
      journey.id,
      { ...toActivityState(state.step, arrived), detail: report.short },
      ARRIVED_DISMISS_S,
    ).catch(() => {});
  }
  setState({ isShowing: false });
  await stopLocation();
}

/**
 * Re-fetches actual bus times for a completed trip whose baseline report wasn't
 * final yet, updating state, LAST_JOURNEY_KEY, and history.
 */
export async function refreshJourneyReport(target?: Journey) {
  const journey = target ?? state.journey;
  if (!journey || journey.arrivedAt === null || !journey.baseline) return null;
  const isCurrent = state.journey?.id === journey.id;
  if (isCurrent) setState({ isRefreshingReport: true });
  try {
    const report = await fetchBaselineAndBuildReport(journey);
    if (isCurrent) {
      setState({ report });
      void AsyncStorage.setItem(
        LAST_JOURNEY_KEY,
        JSON.stringify({ journey, report }),
      ).catch(() => {});
    }
    updateHistoryReport(journey.id, report);
    return report;
  } finally {
    if (isCurrent) setState({ isRefreshingReport: false });
  }
}

async function stopLocation() {
  pauseTicking();
  isLowPowerGps = false;
  await setLocationTracking(false).catch(() => {});
  await setKeepAlive("journey", false);
}

async function syncPowerMode(lowPower: boolean) {
  if (lowPower === isLowPowerGps) return;
  isLowPowerGps = lowPower;
  await setLocationLowPower(lowPower).catch(() => {});
}

let ticking = false;

/** Checks where you are, moves on through the trip, and plans when needed */
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const journey = state.journey;
    if (!journey || journey.arrivedAt !== null) return;
    const now = Date.now();
    if (now - journey.startedAt > getMaxAge(journey)) {
      await endJourney();
      return;
    }
    // Why the route was changed is old news after a while
    const { notice } = state;
    if (!notice) noticeSeen = null;
    else if (noticeSeen?.notice !== notice) {
      noticeSeen = { notice, at: now };
    } else if (now - noticeSeen.at > NOTICE_MS) {
      setState({ notice: null });
    }
    const location = await getCurrentTrackedLocation();
    if (state.journey?.id !== journey.id) return;
    if (location) {
      userTrack = pushTrackPoint(userTrack, location, now);
    }
    setState({ location });

    const target = getTarget(journey);
    const accurate = location ? isAccurate(location, now) : false;

    // Handle scheduled "leave at" / "arrive by" waiting phase
    if (state.isWaitingToLeave) {
      if (location && !journey.origin) {
        updateJourney({
          origin: {
            latitude: location.latitude,
            longitude: location.longitude,
          },
        });
      }
      const planMatchesSchedule =
        !needsPlan &&
        !isReplanning &&
        plannedScheduleKey === scheduleKeyOf(journey.schedule);
      const planStart =
        state.plan && planMatchesSchedule
          ? (getLeaveBy(state.plan)?.time ?? state.plan.start)
          : (journey.schedule?.time ?? null);
      const movedEarly =
        accurate &&
        location &&
        journey.origin &&
        metresBetween(location, journey.origin) > 80;
      const isTimeToLeave =
        planMatchesSchedule && planStart !== null && now >= planStart - 60_000;
      if (movedEarly || isTimeToLeave) {
        setOffFrom = null;
        setState({ isWaitingToLeave: false, hasSetOff: !!movedEarly });
        if (movedEarly) updateJourney({ schedule: null });
        await syncPowerMode(false);
        needsPlan = true;
      } else if (planStart !== null) {
        const msUntilLeave = planStart - now;
        await syncPowerMode(msUntilLeave > IDLE_WAKE_BEFORE_MS);
        if (msUntilLeave <= LEAVE_SOON_MS && msUntilLeave > 0) {
          const key = `leave-scheduled:${journey.id}`;
          if (!sentReminders.has(key)) {
            sentReminders.add(key);
            alertAbout(
              `Time to leave for ${journey.destination.name}`,
              state.plan
                ? describePattern(state.plan)
                : "Get ready to head out",
            );
          }
        }
      }
    } else if (location) {
      if (target.staying) {
        const leaveAt = Math.max(
          stayingUntil(target.staying),
          state.plan ? (getLeaveBy(state.plan)?.time ?? state.plan.start) : 0,
        );
        const msLeft = leaveAt - now;
        await syncPowerMode(msLeft > IDLE_WAKE_BEFORE_MS);

        // Proactive reminder 2 min before leaving a stopover
        if (
          getAlertPreferences().leaveStopoverSoon &&
          msLeft <= LEAVE_SOON_MS &&
          msLeft > 0
        ) {
          const key = `leave-stay:${target.staying.id}`;
          if (!sentReminders.has(key)) {
            sentReminders.add(key);
            alertAbout(
              `Leave ${target.staying.place.name} in 2 min`,
              state.plan
                ? `Next: ${describePattern(state.plan)}`
                : "Your planned stay is almost up",
            );
          }
        }

        const isTimeUp = now >= stayingUntil(target.staying);
        const hasLeft =
          accurate && metresBetween(location, target.staying.place) > LEFT_M;
        if (hasLeft) markDone(target.staying.id, "left");
        else if (isTimeUp) markDone(target.staying.id, "time");
      } else {
        await syncPowerMode(false);
        if (
          // Not while the bus you're on drives past it
          !state.isRiding &&
          accurate &&
          (metresBetween(location, target.place) < ARRIVED_M ||
            getReachedOption(target.stopover, location))
        ) {
          if (target.stopover) {
            const { id, place } = target.stopover;
            // Another one of a flexible stop than the one picked is fine too
            const reached = getReachedOption(target.stopover, location);
            const isOther =
              reached && metresBetween(location, place) >= ARRIVED_M;
            if (isOther) {
              addChange({
                kind: "pick",
                text: `Went to ${reached.place.name} instead of ${place.name}`,
                reason: null,
              });
            }
            updateJourney({
              stopovers: journey.stopovers.map((stopover) =>
                stopover.id === id
                  ? {
                      ...stopover,
                      place: isOther ? reached.place : stopover.place,
                      arrivedAt: now,
                    }
                  : stopover,
              ),
            });
            // The next part is planned from here
            resetProgress();
            setOffFrom = null;
            setState({
              plan: null,
              legIndex: 0,
              isRiding: false,
              hasSetOff: false,
              bus: null,
              vehicle: null,
              busApproach: null,
              sightline: null,
            });
            needsPlan = true;
          } else {
            await finish(journey);
            return;
          }
        } else {
          await advance(location).catch(() => {});
          noteSetOff(location);
        }
      }
    }

    if (!state.isWaitingToLeave) maybeRepick();

    const leaveIn =
      state.isWaitingToLeave && state.plan
        ? (getLeaveBy(state.plan)?.time ?? state.plan.start) - Date.now()
        : 0;
    const replanInterval =
      leaveIn > FAR_AWAY_MS
        ? FAR_REPLAN_MS
        : isLowPowerGps
          ? IDLE_REPLAN_MS
          : REPLAN_MS;
    if (
      state.journey?.arrivedAt === null &&
      !isReplanning &&
      (needsPlan || !state.plan || Date.now() - lastPlannedAt > replanInterval)
    ) {
      // Not more often than the checks, when no route is found.
      // Run asynchronously so slow Entur replans never stall the 4s GPS/boarding loop.
      if (needsPlan || Date.now() - lastPlannedAt > TICK_MS * 2) {
        void replan().then(() => updateStep());
      }
    }
    await updateStep();
  } finally {
    ticking = false;
  }
}

/**
 * Done at a stop on the way: you left it, the time is up, or you said so.
 * The rest of the trip is planned from where you are, now.
 */
function markDone(id: string, how: "left" | "time" | "manual") {
  const journey = state.journey;
  const stopover = journey?.stopovers.find((other) => other.id === id);
  if (!journey || !stopover || stopover.done) return;
  const now = Date.now();
  const { arrivedAt } = stopover;
  const until = arrivedAt === null ? null : stayingUntil(stopover);
  const isEarly = until !== null && now < until - EARLY_MS;
  updateJourney({
    stopovers: journey.stopovers.map((other) =>
      other.id === id ? { ...other, done: true, leftAt: now } : other,
    ),
  });
  const name = stopover.place.name;
  if (arrivedAt === null) {
    addChange({
      kind: "visit",
      text: `Marked ${name} as done`,
      reason: "Before it was noticed you were there",
    });
    switchReason = `Done at ${name}`;
  } else if (isEarly) {
    const stayed = Math.max(1, Math.round((now - arrivedAt) / 60000));
    addChange({
      kind: "visit",
      text: `Done at ${name} after ${formatDuration(stayed * 60000)} of ${formatDuration(stopover.minutes * 60000)}`,
      reason: how === "manual" ? "You said you were done" : "You left early",
    });
    switchReason = `Done early at ${name}`;
  }
  void syncPowerMode(false);
  // Walked away, you've set off. Otherwise it's counted from where you are.
  setOffFrom = null;
  setState({ hasSetOff: how === "left" });
  // From where you are now, which may be earlier than was planned for
  dropPlan();
  needsPlan = true;
  needsRepick = true;
}

let interval: ReturnType<typeof setInterval> | null = null;

function startTicking() {
  interval ??= setInterval(() => void tick(), TICK_MS);
}

function pauseTicking() {
  if (interval) clearInterval(interval);
  interval = null;
}

/** Turns the GPS on, and keeps the app running while the phone is locked */
async function startLocation() {
  const permission = await requestLocationPermission();
  setState({ permission });
  await setLocationTracking(true);
  await setKeepAlive("journey", true);
}

const newId = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * Starts a trip to `destination` from where you are, in place of any other,
 * and shows it on the Lock Screen. Supports optional upfront stopovers and
 * a future "leave at" / "arrive by" schedule.
 */
export async function startJourney(
  destination: Place,
  options?: {
    stopovers?: DraftStopover[];
    schedule?: JourneySchedule | null;
    useRentals?: boolean;
    preferTransit?: boolean;
  },
) {
  const previous = state.journey;
  if (previous && BusLiveActivity) {
    void BusLiveActivity.endJourney(previous.id).catch(() => {});
  }
  const now = Date.now();
  const schedule =
    options?.schedule && options.schedule.time > now + 60_000
      ? options.schedule
      : null;
  const stopovers: Stopover[] = (options?.stopovers ?? []).map((draft) => ({
    id: newId(),
    place: draft.place,
    minutes: draft.minutes,
    arrivedAt: null,
    done: false,
    flexible: draft.flexible
      ? {
          query: draft.flexible.query,
          label: draft.flexible.label,
          options: draft.flexible.options,
          rankedAt: now,
        }
      : null,
  }));
  const journey: Journey = {
    id: newId(),
    destination,
    stopovers,
    useRentals: options?.useRentals ?? false,
    preferTransit: options?.preferTransit ?? false,
    schedule,
    arriveBy: schedule?.mode === "arriveBy" ? schedule.time : null,
    origin: null,
    startedAt: now,
    arrivedAt: null,
    activities: [],
    changes: [],
    baseline: null,
  };
  resetProgress();
  resetVehicleTracker(vehicleTracker);
  plannedScheduleKey = null;
  userTrack = [];
  congestionCache = null;
  dismissed = null;
  historyDismissed = null;
  setOffFrom = null;
  setOffAt = null;
  switchReason = null;
  rideOn = null;
  needsRepick = false;
  pendingAlert = null;
  alerted = null;
  isLowPowerGps = false;
  sentReminders.clear();
  callsByJourney.clear();
  routesByJourney.clear();
  routeLoads.clear();
  activeVehicles = null;
  farBusFetch = null;
  lastAtStop = null;
  otherCalls.clear();
  laterCache.clear();
  hubOnwardsCache.clear();
  setState({
    ...EMPTY,
    journey,
    isWaitingToLeave: schedule !== null,
    permission: state.permission,
  });
  void saveJourney(journey);
  void addRecentPlace(destination);
  for (const s of stopovers) {
    if (!s.flexible) void addRecentPlace(s.place);
  }
  needsPlan = true;
  await startLocation();
  await tick();
  startTicking();
  await showJourneyOnLockScreen().catch(() => false);
  void requestBusAlerts();
}

/** Starts a fresh copy of a previously completed journey */
export async function repeatJourney(past: Journey) {
  const drafts: DraftStopover[] = past.stopovers.map((stopover) => ({
    place: stopover.place,
    minutes: stopover.minutes,
    flexible: stopover.flexible
      ? {
          query: stopover.flexible.query,
          label: stopover.flexible.label,
          options: stopover.flexible.options,
        }
      : null,
  }));
  await startJourney(past.destination, {
    stopovers: drafts,
    useRentals: past.useRentals,
    preferTransit: past.preferTransit,
  });
}

/**
 * Marks the trip as started now: the Lock Screen counts down to the stop
 * instead of when to leave, and a scheduled start is cancelled.
 */
export function startTripNow() {
  if (!state.journey || state.journey.arrivedAt !== null) return;
  const wasWaiting = state.isWaitingToLeave;
  const hadSchedule = !!state.journey.schedule;
  plannedScheduleKey = null;
  setOffFrom = null;
  setOffAt = Date.now();
  setState({ isWaitingToLeave: false, hasSetOff: true });
  if (wasWaiting || hadSchedule) {
    updateJourney({ schedule: null });
    void syncPowerMode(false);
  }
  needsPlan = true;
  // Switch the card right away, then plan from where you are now
  void updateStep();
  void tick();
}

/** Cancels waiting for a scheduled start time and leaves immediately */
export function leaveNow() {
  startTripNow();
}

/** Manual override when GPS/Entur lags: user confirms they boarded the bus */
export function markOnBus() {
  const { plan, legIndex, isRiding } = state;
  if (!plan || isRiding) return;
  const leg = plan.legs[legIndex];
  if (!leg || !isTransit(leg)) return;
  unsureTicks = 0;
  departedSeenAt = null;
  setState({
    isRiding: true,
    bus: null,
    busApproach: null,
    sightline: null,
    notice: null,
  });
  needsPlan = true;
  void tick();
}

/** Manual override when user sees their bus leave without them */
export function markMissedBus() {
  const { plan, legIndex, isRiding } = state;
  if (!plan || isRiding) return;
  const leg = plan.legs[legIndex];
  if (!leg || !isTransit(leg)) return;
  breakPlan(`Missed line ${leg.line}`);
  void tick();
}

/** Manual override when user gets off the bus early or at their stop */
export function markGotOff() {
  const { plan, legIndex, isRiding } = state;
  if (!plan || !isRiding) return;
  const isLast = legIndex === plan.legs.length - 1;
  resetProgress();
  resetVehicleTracker(vehicleTracker);
  setState({
    isRiding: false,
    bus: null,
    vehicle: null,
    busApproach: null,
    congestion: null,
    legIndex: isLast ? legIndex : legIndex + 1,
    notice: null,
  });
  needsPlan = true;
  void tick();
}

/**
 * Fetches active buses near the user right now for the manual
 * "I'm on a different bus" picker.
 */
export async function getNearbyBusesForSwitch(): Promise<
  { vehicle: ActiveVehicle; distance: number }[]
> {
  const location = state.location ?? (await getCurrentTrackedLocation());
  if (!location) return [];
  const now = Date.now();
  const currentLeg = state.plan?.legs[state.legIndex] ?? null;
  const vehicles = await getActiveVehicles(location, currentLeg, now);
  const motion = analyzeMotion(userTrack, now);
  return listNearbyVehicles(vehicles, location, now, {
    excludeJourneyId: state.isRiding ? currentLeg?.journeyId : null,
    userHeading: motion.heading,
    maxDistanceM: 800,
    limit: 8,
  });
}

/**
 * Manual override: user picks a different bus they actually boarded,
 * immediately adopting it and replanning from its upcoming stops.
 */
export async function switchToActiveBus(
  picked: ActiveVehicle,
): Promise<boolean> {
  const location = state.location ?? (await getCurrentTrackedLocation());
  if (!location || !state.journey || state.journey.arrivedAt !== null) {
    return false;
  }
  const now = Date.now();
  const currentLeg = state.plan?.legs[state.legIndex] ?? null;
  const plannedBus =
    currentLeg && isTransit(currentLeg)
      ? currentLeg
      : (state.plan?.legs.slice(state.legIndex).find(isTransit) ?? null);
  const motion = analyzeMotion(userTrack, now);
  const other = await buildOtherRide(
    {
      journeyId: picked.journeyId,
      date: picked.date ?? todayLocalDate(now),
      vehicle: picked,
    },
    location,
    motion,
    plannedBus,
    now,
  );
  if (!other) return false;
  adoptOtherRide(plannedBus, other);
  void tick();
  return true;
}

/**
 * Brings the trip back to the Lock Screen, like after it was swiped away.
 * Resolves with whether it's shown, which it isn't on Android.
 */
export async function showJourneyOnLockScreen() {
  const { journey, step } = state;
  if (!BusLiveActivity?.isSupported() || !journey || !step) return false;
  if (journey.arrivedAt !== null) return false;
  await BusLiveActivity.showJourney(journey.id, toActivityState(step, journey));
  if (state.journey?.id === journey.id) setState({ isShowing: true });
  return true;
}

export async function endJourney() {
  const journey = state.journey;
  resetProgress();
  resetVehicleTracker(vehicleTracker);
  plannedScheduleKey = null;
  userTrack = [];
  congestionCache = null;
  setOffAt = null;
  setState({ ...EMPTY, permission: state.permission });
  void saveJourney(null);
  void AsyncStorage.removeItem(LAST_JOURNEY_KEY).catch(() => {});
  if (journey) void watchTrip.end(null);
  if (journey && BusLiveActivity) {
    await BusLiveActivity.endJourney(journey.id).catch(() => {});
  }
  await stopLocation();
}

/**
 * Forgets the route, as where you're going next may have changed. The bus
 * you're on is remembered, to plan from the stops it gets to.
 */
function dropPlan() {
  if (state.isRiding && state.plan) {
    rideOn = state.plan.legs[state.legIndex];
    setState({ plan: null, suggestion: null, alternatives: [] });
  } else {
    resetProgress();
    setState({
      plan: null,
      legIndex: 0,
      bus: null,
      vehicle: null,
      busApproach: null,
      sightline: null,
      suggestion: null,
      alternatives: [],
    });
  }
}

/**
 * Plans again right away, after the trip was changed. It's another trip
 * now, so the first route to compare with at the end is found again.
 */
function changed(text: string) {
  addChange({ kind: "edit", text, reason: null });
  updateJourney({ baseline: null });
  dropPlan();
  dismissed = null;
  laterCache.clear();
  needsPlan = true;
  needsRepick = true;
  void tick();
}

/**
 * Adds a stop on the way, after the ones already there, to stay at for
 * `minutes`. The whole trip is planned again with it.
 */
export function addStopover(place: Place, minutes: number) {
  const journey = state.journey;
  if (!journey || journey.arrivedAt !== null) return;
  updateJourney({
    stopovers: [
      ...journey.stopovers,
      { id: newId(), place, minutes, arrivedAt: null, done: false },
    ],
  });
  void addRecentPlace(place);
  changed(
    `Added a stop at ${place.name} for ${formatDuration(minutes * 60000)}`,
  );
}

/**
 * Where a stop on the way at `position` among the ones still to go to is
 * gone to from, when, and where to after it. One past the last is for a new
 * one. Null when it's not known where you are.
 */
function getWayAround(journey: Journey, position: number) {
  const left = journey.stopovers.filter((stopover) => !stopover.done);
  const staying = left[0]?.arrivedAt != null ? left[0] : null;
  const ahead = staying ? left.slice(1) : left;
  const now = Date.now();
  let from: (TripOrigin & Coordinates) | null = null;
  let when: number;
  if (position === 0) {
    if (staying) {
      from = {
        latitude: staying.place.latitude,
        longitude: staying.place.longitude,
      };
      when = Math.max(now, stayingUntil(staying));
    } else if (state.isRiding && state.plan) {
      // While riding a bus, plan from its next stop instead of mid-road GPS
      const ride = state.plan.legs[state.legIndex];
      const calls = ride?.journeyId
        ? callsByJourney.get(ride.journeyId)
        : undefined;
      const next =
        ride && calls ? getNextStop(ride, calls, vehicle, now) : null;
      if (next && next.call.latitude !== null && next.call.longitude !== null) {
        from = {
          quayId: next.call.quayId,
          latitude: next.call.latitude,
          longitude: next.call.longitude,
        };
        when = next.time;
      } else if (state.location) {
        from = {
          latitude: state.location.latitude,
          longitude: state.location.longitude,
        };
        when = now;
      } else {
        when = now;
      }
    } else if (state.location) {
      from = {
        latitude: state.location.latitude,
        longitude: state.location.longitude,
      };
      when = now;
    } else {
      when = now;
    }
  } else {
    const before = ahead[position - 1];
    from = before
      ? { latitude: before.place.latitude, longitude: before.place.longitude }
      : null;
    // When you're there, from the route to it
    const arrival =
      position === 1
        ? state.plan?.end
        : state.later[position - 2]?.pattern?.end;
    when = (arrival ?? now) + (before?.minutes ?? 0) * 60 * 1000;
  }
  if (!from) return null;
  return {
    from,
    when,
    to: ahead[position + 1]?.place ?? journey.destination,
  };
}

/**
 * The places a flexible stop added now could be, like every Rema 1000 on
 * the way, best first, to show before it's added. Also supports ranking for
 * a draft trip before it starts when `draftContext` is passed.
 */
export async function rankFlexibleStop(
  query: string,
  minutes: number,
  draftContext?: {
    from: Coordinates;
    to: Place;
    when?: number;
    preferTransit?: boolean;
  },
) {
  if (draftContext) {
    return rankOptions({
      query,
      from: draftContext.from,
      to: draftContext.to,
      when: draftContext.when ?? Date.now(),
      minutes,
      useRentals: false,
      walkSpeed: getWalkSpeed(),
      preferTransit: draftContext.preferTransit,
    });
  }
  const journey = state.journey;
  if (!journey || journey.arrivedAt !== null) return [];
  const left = journey.stopovers.filter((stopover) => !stopover.done);
  const staying = left[0]?.arrivedAt != null ? 1 : 0;
  const way = getWayAround(journey, left.length - staying);
  if (!way) throw new Error("It’s not known where you are yet");
  return rankOptions({
    query,
    ...way,
    minutes,
    useRentals: journey.useRentals,
    walkSpeed: getWalkSpeed(),
    preferTransit: journey.preferTransit,
  });
}

/**
 * Adds a flexible stop, after the ones already there: the best of
 * `options` is gone to, and another is picked on the way when it's
 * quicker, like after a missed bus
 */
export function addFlexibleStop(
  query: string,
  label: string,
  minutes: number,
  options: FlexibleOption[],
) {
  const journey = state.journey;
  const best = options[0];
  if (!journey || journey.arrivedAt !== null || !best) return;
  updateJourney({
    stopovers: [
      ...journey.stopovers,
      {
        id: newId(),
        place: best.place,
        minutes,
        arrivedAt: null,
        done: false,
        flexible: { query, label, options, rankedAt: Date.now() },
      },
    ],
  });
  changed(
    `Added a flexible stop at a ${label} for ${formatDuration(minutes * 60000)}, picked ${best.place.name}`,
  );
}

/**
 * Goes to this one of a flexible stop, and no other: it's a stop like any
 * other from then on
 */
export function pickFlexibleOption(id: string, place: Place) {
  const journey = state.journey;
  const stopover = journey?.stopovers.find((other) => other.id === id);
  if (!journey || !stopover?.flexible || stopover.arrivedAt !== null) return;
  updateJourney({
    stopovers: journey.stopovers.map((other) =>
      other.id === id ? { ...other, place, flexible: null } : other,
    ),
  });
  changed(`Picked ${place.name} for the ${stopover.flexible.label} stop`);
}

/** The one of a flexible stop you're at, when it's not the one picked */
function getReachedOption(stopover: Stopover | null, location: Coordinates) {
  return (
    stopover?.flexible?.options.find(
      (option) => metresBetween(location, option.place) < ARRIVED_M,
    ) ?? null
  );
}

/**
 * Picks the next flexible stop again, now and then and after a change, and
 * goes to another one when it's quicker. Not while you're on a bus, or
 * close to the one picked, as it's too late then.
 */
function maybeRepick() {
  const journey = state.journey;
  if (!journey || journey.arrivedAt !== null || isRepicking) return;
  const { stopover } = getTarget(journey);
  const flexible = stopover?.flexible;
  if (!stopover || !flexible || state.isRiding || !state.location) {
    needsRepick = false;
    return;
  }
  const age = Date.now() - flexible.rankedAt;
  // Just picked, like when it was added
  if (age < TICK_MS * 4) needsRepick = false;
  if (!needsRepick && age < REPICK_MS) return;
  if (metresBetween(state.location, stopover.place) < PICKED_NEAR_M) return;
  const way = getWayAround(journey, 0);
  if (!way) return;
  needsRepick = false;
  isRepicking = true;
  void rankOptions({
    query: flexible.query,
    ...way,
    minutes: stopover.minutes,
    useRentals: journey.useRentals,
    walkSpeed: getWalkSpeed(),
    preferTransit: journey.preferTransit,
  })
    .then((options) => {
      const current = state.journey?.stopovers.find(
        (other) => other.id === stopover.id,
      );
      if (
        !state.journey ||
        state.journey.id !== journey.id ||
        !current?.flexible ||
        current.arrivedAt !== null ||
        current.done
      ) {
        return;
      }
      const best = options[0];
      const picked = options.find(
        (option) => metresBetween(option.place, current.place) < ARRIVED_M,
      );
      // Only for a while quicker, or when the one picked has no route now
      const isBetter =
        best &&
        best !== picked &&
        (!picked || picked.endAt - best.endAt >= SUGGEST_MS);
      updateJourney({
        stopovers: state.journey.stopovers.map((other) =>
          other.id === current.id
            ? {
                ...other,
                place: isBetter ? best.place : other.place,
                flexible: {
                  ...flexible,
                  options: options.length > 0 ? options : flexible.options,
                  rankedAt: Date.now(),
                },
              }
            : other,
        ),
      });
      if (!isBetter) return;
      const minutes = picked
        ? Math.round((picked.endAt - best.endAt) / 60000)
        : null;
      addChange({
        kind: "pick",
        text: `Picked ${best.place.name} instead of ${current.place.name}`,
        reason:
          minutes !== null
            ? `It gets you on ${minutes} min sooner`
            : `No route to ${current.place.name} now`,
      });
      dropPlan();
      const notice =
        minutes !== null
          ? `${best.place.name} gets you on ${minutes} min sooner`
          : `${best.place.name} is quicker to get to now`;
      alertAbout(notice);
      setState({ notice });
      needsPlan = true;
      void tick();
    })
    .catch(() => {})
    .finally(() => {
      isRepicking = false;
    });
}

export function removeStopover(id: string) {
  const journey = state.journey;
  if (!journey) return;
  updateJourney({
    stopovers: journey.stopovers.filter((stopover) => stopover.id !== id),
  });
  changed(
    `Took away the stop at ${journey.stopovers.find((stopover) => stopover.id === id)?.place.name ?? "a place"}`,
  );
}

/** Moves a stop on the way earlier (-1) or later (1) */
export function moveStopover(id: string, by: -1 | 1) {
  const journey = state.journey;
  if (!journey) return;
  const stopovers = [...journey.stopovers];
  const index = stopovers.findIndex((stopover) => stopover.id === id);
  const other = index + by;
  // Not past the ones you've been to, or are at
  if (index < 0 || other < 0 || other >= stopovers.length) return;
  if (stopovers[index].arrivedAt !== null) return;
  if (stopovers[other].arrivedAt !== null || stopovers[other].done) return;
  [stopovers[index], stopovers[other]] = [stopovers[other], stopovers[index]];
  updateJourney({ stopovers });
  changed("Changed the order of the stops");
}

/** Changes how long is stayed at a stop on the way */
export function setStopoverMinutes(id: string, minutes: number) {
  const journey = state.journey;
  if (!journey) return;
  updateJourney({
    stopovers: journey.stopovers.map((stopover) =>
      stopover.id === id ? { ...stopover, minutes } : stopover,
    ),
  });
  const name = journey.stopovers.find((stopover) => stopover.id === id)?.place
    .name;
  changed(
    `Changed the stay at ${name ?? "a stop"} to ${formatDuration(minutes * 60000)}`,
  );
}

/**
 * The stop on the way that can be marked as done: the one you're at, or the
 * next one when you're close to it. Null otherwise.
 */
export function getFinishableStopover(
  journey: Journey | null,
  location: Coordinates | null,
): Stopover | null {
  if (!journey || journey.arrivedAt !== null) return null;
  const target = getTarget(journey);
  if (target.staying) return target.staying;
  const next = target.stopover;
  if (!next || !location) return null;
  return metresBetween(location, next.place) <= NEAR_M ? next : null;
}

/**
 * Done at a stop on the way, like when the shopping went faster than
 * planned. Nothing has to be marked: the stay also ends when the time is up,
 * or when you walk away.
 */
export function finishStopover(id: string) {
  const { journey, location } = state;
  if (getFinishableStopover(journey, location)?.id !== id) return;
  markDone(id, "manual");
  void tick();
}

/** Whether electric scooters and bikes are used, for all or part of the way */
export function setUseRentals(useRentals: boolean) {
  if (!state.journey) return;
  updateJourney({ useRentals });
  changed(
    useRentals
      ? "Turned on electric scooters and bikes"
      : "Turned off electric scooters and bikes",
  );
}

/** Mostly by bus: long walks are avoided, also when they're quicker */
export function setPreferTransit(preferTransit: boolean) {
  if (!state.journey) return;
  updateJourney({ preferTransit });
  changed(
    preferTransit ? "Turned on mostly by bus" : "Turned off mostly by bus",
  );
}

/**
 * Whether the time of the trip can still be changed: before you've set off,
 * or while waiting to
 */
export function canReschedule(state: JourneyState) {
  const { journey } = state;
  if (!journey || journey.arrivedAt !== null) return false;
  if (state.isWaitingToLeave) return true;
  return (
    !state.isRiding &&
    state.legIndex === 0 &&
    journey.activities.length <= 1 &&
    journey.stopovers.every((stopover) => stopover.arrivedAt === null)
  );
}

/**
 * Leaves at, or arrives by, another time than now, or now with null. Only
 * before you've set off.
 */
export function setSchedule(schedule: JourneySchedule | null) {
  const journey = state.journey;
  if (!journey || !canReschedule(state)) return;
  if (!schedule || schedule.time <= Date.now() + 60_000) {
    const hadSchedule = !!journey.schedule || state.isWaitingToLeave;
    plannedScheduleKey = null;
    setOffFrom = null;
    setState({ isWaitingToLeave: false, suggestion: null });
    updateJourney({ schedule: null, arriveBy: null });
    if (hadSchedule) {
      void syncPowerMode(false);
      dismissed = null;
      laterCache.clear();
      needsPlan = true;
      void updateStep();
      void tick();
    }
    return;
  }
  sentReminders.delete(`leave-scheduled:${journey.id}`);
  plannedScheduleKey = null;
  setOffFrom = null;
  setState({ isWaitingToLeave: true, hasSetOff: false, suggestion: null });
  // Where you are when the time comes is where it's from.
  // Keep the current `plan` rendered while replanning so the map doesn't unmount
  // and jump the ScrollView away from TripTimePicker.
  updateJourney({
    schedule,
    arriveBy: schedule.mode === "arriveBy" ? schedule.time : null,
    origin: null,
    activities: [],
    baseline: null,
  });
  addChange({
    kind: "edit",
    text:
      schedule.mode === "leaveAt"
        ? `Set to leave at ${formatWhen(schedule.time)}`
        : `Set to arrive by ${formatWhen(schedule.time)}`,
    reason: null,
  });
  dismissed = null;
  laterCache.clear();
  needsPlan = true;
  needsRepick = true;
  void updateStep();
  void tick();
}

/**
 * Whether you've set off for the next bus: away from where you were when
 * the walk was to start, or further on in the route
 */
function noteSetOff(location: DeviceLocation) {
  if (state.hasSetOff || state.isWaitingToLeave) return;
  if (state.isRiding || state.legIndex > 0) {
    setOffAt ??= Date.now();
    setState({ hasSetOff: true });
    return;
  }
  if (!isAccurate(location)) return;
  setOffFrom ??= { latitude: location.latitude, longitude: location.longitude };
  if (metresBetween(location, setOffFrom) > SET_OFF_M) {
    setOffAt = Date.now();
    setState({ hasSetOff: true });
  }
}

/** Switches to the route past delays say is a better bet */
export function acceptHistorySuggestion() {
  const suggestion = state.historySuggestion;
  if (!suggestion || !state.plan) return;
  const share = suggestion.outlook.onTime;
  noteSwitch(
    suggestion.pattern,
    suggestion.reason === "late" && share !== null
      ? `Past delays: there in time on ${Math.round(share * 100)}% of days`
      : "Past delays: a change of bus that's often missed",
  );
  adopt(suggestion.pattern, state.isRiding);
  setState({ historySuggestion: null, notice: null });
  needsPlan = true;
  void tick();
}

/** Keeps the route, and doesn't suggest the other one again */
export function dismissHistorySuggestion() {
  const suggestion = state.historySuggestion;
  if (!suggestion) return;
  historyDismissed = patternSignature(suggestion.pattern);
  addChange({
    kind: "kept",
    text: "Kept your route when past delays suggested another",
    reason: null,
  });
  setState({ historySuggestion: null });
}

/** Switches to the route that was suggested */
export function acceptSuggestion() {
  const { suggestion } = state;
  if (!suggestion) return;
  const faster = `${Math.round(suggestion.savesMs / 60000)} min faster`;
  noteSwitch(
    suggestion.pattern,
    suggestion.reason ? `${faster} (${suggestion.reason})` : faster,
  );
  adopt(suggestion.pattern, state.isRiding);
  setState({ notice: null });
  needsPlan = true;
  void tick();
}

/**
 * Switches to another way to the next place, picked on the map. A faster
 * one than it isn't suggested afterwards, as it was there to pick.
 */
export function chooseRoute(pattern: TripPattern) {
  const { plan, alternatives } = state;
  const signature = patternSignature(pattern);
  if (!plan || patternSignature(plan) === signature) return;
  const fastest = [plan, ...alternatives].reduce((best, other) =>
    other.end < best.end ? other : best,
  );
  const fastestSignature = patternSignature(fastest);
  if (fastestSignature !== signature) dismissed = fastestSignature;
  const minutes = Math.round((pattern.end - plan.end) / 60000);
  noteSwitch(
    pattern,
    minutes > 0
      ? `You picked it, ${minutes} min later`
      : minutes < 0
        ? `You picked it, ${-minutes} min earlier`
        : "You picked it",
  );
  adopt(pattern, state.isRiding);
  setState({ notice: null });
  needsPlan = true;
  void tick();
}

/** Keeps the route, and doesn't suggest the other one again */
export function dismissSuggestion() {
  const { suggestion } = state;
  if (!suggestion) return;
  dismissed = patternSignature(suggestion.pattern);
  const route = describePattern(suggestion.pattern);
  addChange({
    kind: "kept",
    text: `Kept your route when ${route.charAt(0).toLowerCase()}${route.slice(1)} was found`,
    reason: `It was ${Math.round(suggestion.savesMs / 60000)} min faster`,
  });
  setState({ suggestion: null });
  void updateStep();
}

function handleLiveActivityAction(action: JourneyAction) {
  if (action === "switch") {
    acceptSuggestion();
  } else if (action === "finish_stopover") {
    const finishable = getFinishableStopover(state.journey, state.location);
    if (finishable) finishStopover(finishable.id);
  } else if (action === "start_trip") {
    startTripNow();
  }
}

/**
 * Keeps the trip going: where you are and where the bus is every few
 * seconds, and a look for a better route every half minute. The app is kept
 * running with background location updates, so the Lock Screen keeps up
 * while the phone is locked. Without them, it does while the app is open.
 */
export function startJourneys() {
  const drainPendingActions = () => {
    if (!BusLiveActivity) return;
    void BusLiveActivity.consumePendingJourneyActions()
      .then((actions) => {
        for (const action of actions) handleLiveActivityAction(action);
      })
      .catch(() => {});
  };

  const actionSub = BusLiveActivity?.addJourneyActionListener(
    handleLiveActivityAction,
  );

  const resume = () => {
    drainPendingActions();
    const journey = state.journey;
    if (!journey || journey.arrivedAt !== null) return;
    if (BusLiveActivity) {
      setState({ isShowing: BusLiveActivity.isJourneyActive(journey.id) });
    }
    // Re-check location permission in case the user enabled it in Settings
    void getLocationPermission().then(async (permission) => {
      const wasDenied = state.permission !== "granted";
      if (permission !== state.permission) setState({ permission });
      if (permission === "granted" && wasDenied) {
        await setLocationTracking(true);
        await setKeepAlive("journey", true);
        needsPlan = true;
      }
      void tick();
    });
    startTicking();
  };

  void AsyncStorage.getItem(JOURNEY_KEY)
    .then(async (stored) => {
      const journey: Journey | null = stored ? JSON.parse(stored) : null;
      if (state.journey) return;
      if (
        !journey ||
        journey.arrivedAt !== null ||
        Date.now() - journey.startedAt > getMaxAge(journey)
      ) {
        if (journey) void saveJourney(null);
        // The report of the last trip can still be read
        const last = await AsyncStorage.getItem(LAST_JOURNEY_KEY);
        const ended: { journey: Journey; report: JourneyReport } | null = last
          ? JSON.parse(last)
          : null;
        if (!ended || state.journey) return;
        if (Date.now() - ended.report.arrivedAt > REPORT_AGE_MS) {
          void AsyncStorage.removeItem(LAST_JOURNEY_KEY).catch(() => {});
          return;
        }
        setState({ journey: ended.journey, report: ended.report });
        await updateStep();
        return;
      }
      const isWaiting =
        !!journey.schedule && journey.schedule.time > Date.now() + 60_000;
      setState({
        // Trips from before there were reports have none of it
        journey: {
          ...journey,
          activities: journey.activities ?? [],
          changes: journey.changes ?? [],
          baseline: journey.baseline ?? null,
        },
        isWaitingToLeave: isWaiting,
      });
      needsPlan = true;
      await startLocation();
      if (AppState.currentState === "active") resume();
    })
    .catch(() => {});

  const subscription = AppState.addEventListener("change", (appState) => {
    if (appState === "active") resume();
    // Keep running in background only while trip is active AND (Live Activity is
    // showing on iOS, or Live Activities aren't supported). Swiping away the
    // Live Activity stops background drain instead of running for 6 hours.
    else if (appState === "background") {
      const isOnTrip = state.journey?.arrivedAt === null;
      const shouldKeepRunning =
        isOnTrip && (!BusLiveActivity?.isSupported() || state.isShowing);
      void setKeepAlive("journey", shouldKeepRunning).then((isRunning) => {
        if (!isRunning && AppState.currentState === "background") {
          pauseTicking();
        }
      });
    }
  });
  return () => {
    pauseTicking();
    subscription.remove();
    actionSub?.remove();
    void setKeepAlive("journey", false);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getState = () => state;

export function useJourney() {
  return useSyncExternalStore(subscribe, getState);
}
