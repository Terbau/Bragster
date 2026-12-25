/**
 * Entur's open APIs, with the stops, departures and vehicles of everyone who
 * runs public transport in Norway, like AtB and Ruter. Not all of them send
 * where their vehicles are: AtB does, and Ruter only sends the times, so its
 * positions come from elsewhere, see `ruter-vehicles.ts`.
 * https://developer.entur.org
 */

import {
  type Coordinates,
  ENTUR_HEADERS,
  enturGraphql,
  fetchWithTimeout,
  JOURNEY_PLANNER_URL,
  metresBetween,
  parseSituations,
  type RawSituation,
  type ServiceSituation,
} from "./bus-utils";
import { codespaceOf, regionOf, SEARCH_COUNTIES } from "./regions";
import { fetchRuterVehicle } from "./ruter-vehicles";
import { type LineInfo, lookOf, type TransportLook } from "./transport-colors";

const VEHICLES_URL = "https://api.entur.io/realtime/v2/vehicles/graphql";
const GEOCODER_URL = "https://api.entur.io/geocoder/v1/autocomplete";

/** A vehicle position older than this isn't trusted over the stop times */
const VEHICLE_MAX_AGE_MS = 2 * 60 * 1000;

/** A bus without live data is still followed this long after its timetable time */
export const NO_LIVE_GRACE_MS = 5 * 60 * 1000;

export type { ServiceSituation } from "./bus-utils";

export interface BusStop {
  /** Like "NSR:StopPlace:41613" */
  id: string;
  name: string;
  /** Like "Trondheim" */
  locality: string | null;
}

export interface NearbyStop extends BusStop {
  /** Metres away */
  distance: number;
  latitude: number;
  longitude: number;
}

export interface Departure {
  journeyId: string;
  /** The day the trip is run on, like "2026-11-14". Trips after midnight
   belong to the day before. */
  date: string;
  /** The stop's place in the trip, as stops can come up more than once */
  stopPosition: number;
  /** Like "3" */
  line: string;
  /** Like "bus", "tram", "rail", or "water" */
  mode: string;
  /** Its colours */
  look: TransportLook;
  /** Like "Lohove via sentrum" */
  destination: string;
  quayId: string;
  /** The platform, like "P1", if the stop has more than one */
  platform: string | null;
  aimedArrival: Date;
  expectedArrival: Date;
  expectedDeparture: Date;
  realtime: boolean;
  cancelled: boolean;
  situations: ServiceSituation[];
}

/** One part of a stop: a platform, or one side of the road */
export interface StopQuay {
  id: string;
  /** Like "P1", if it has one */
  platform: string | null;
  /** Like "ved Bunnpris" */
  description: string | null;
  /** Where its buses go, like ["Lohove", "Strindheim"], most buses first */
  towards: string[];
  departures: Departure[];
}

export interface TripCall {
  /** From 0, the same as `Departure.stopPosition` */
  position: number;
  quayId: string;
  name: string;
  /** Platform code like "P1" if the stop has more than one */
  platform: string | null;
  /** Where the platform is */
  latitude: number | null;
  longitude: number | null;
  aimedArrival: Date;
  /** When the bus is scheduled to leave by the timetable (defaults to aimedArrival if absent) */
  aimedDeparture?: Date;
  expectedArrival: Date;
  expectedDeparture: Date;
  /** Set once the bus has got there, with real-time data */
  actualArrival: Date | null;
  /** Set once the bus has left */
  actualDeparture: Date | null;
  realtime: boolean;
  cancelled: boolean;
  situations: ServiceSituation[];
}

/** Where the bus is, from its GPS */
export interface VehiclePosition {
  /** The stop it last passed, or is at, from 0 (-1 when order is unavailable) */
  lastStopPosition: number;
  /** Quay id of `monitoredCall` when Entur provides it, to validate or resolve `lastStopPosition` */
  stopPointRef?: string | null;
  atStop: boolean;
  /** 0-1, how far it has come from that stop to the next */
  progressToNext: number | null;
  latitude: number;
  longitude: number;
  /** Direction of travel in degrees clockwise from north (0–360) */
  bearing?: number | null;
  /** Reported schedule delay in seconds (positive = late) */
  delaySeconds?: number | null;
  updatedAt: Date;
}

/** A vehicle that's out on a trip right now */
export interface ActiveVehicle extends VehiclePosition {
  /** The trip it's running, see `Departure` */
  journeyId: string;
  /** The day the trip is run on, null when Entur doesn't say */
  date: string | null;
  /** Public line number like "14", when Entur provides it */
  line?: string | null;
  /** Line ref like "ATB:Line:2_14", when Entur provides it */
  lineRef?: string | null;
  /** Its colours, when they're known */
  look?: TransportLook;
}

/** A recent or upcoming bus call observed at a quay, used to measure live corridor congestion */
export interface QuayCall {
  quayId: string;
  journeyId: string;
  line: string | null;
  aimedArrival: Date;
  aimedDeparture: Date;
  expectedArrival: Date;
  expectedDeparture: Date;
  actualArrival: Date | null;
  actualDeparture: Date | null;
  realtime: boolean;
  cancelled: boolean;
}

/** Stops called something like `text`, the ones near `near` first */
export async function searchStops(
  text: string,
  near: Coordinates,
): Promise<BusStop[]> {
  const params = new URLSearchParams({
    text,
    layers: "venue",
    size: "15",
    lang: "no",
    "focus.point.lat": String(near.latitude),
    "focus.point.lon": String(near.longitude),
    "boundary.county_ids": SEARCH_COUNTIES,
  });
  const response = await fetchWithTimeout(
    `${GEOCODER_URL}?${params}`,
    { headers: ENTUR_HEADERS },
    8_000,
  );
  if (!response.ok) {
    throw new Error(`Couldn't search for stops (${response.status})`);
  }
  const body = (await response.json()) as {
    features: {
      properties: { id: string; name: string; locality?: string };
    }[];
  };
  return (
    body.features
      // Addresses and places with a stop nearby have other ids
      .filter((feature) => feature.properties.id.startsWith("NSR:StopPlace:"))
      .map((feature) => ({
        id: feature.properties.id,
        name: feature.properties.name,
        locality: feature.properties.locality ?? null,
      }))
  );
}

const NEARBY_STOPS_QUERY = `
query NearbyStops($lat: Float!, $lon: Float!, $maxDistance: Float!, $maxResults: Int!) {
  nearest(
    latitude: $lat
    longitude: $lon
    maximumDistance: $maxDistance
    maximumResults: $maxResults
    filterByPlaceTypes: [stopPlace]
  ) {
    edges {
      node {
        distance
        place {
          ... on StopPlace {
            id
            name
            latitude
            longitude
          }
        }
      }
    }
  }
}`;

interface NearbyStopsData {
  nearest: {
    edges: {
      node: {
        distance: number;
        place: {
          id?: string;
          name?: string;
          latitude?: number;
          longitude?: number;
        } | null;
      };
    }[];
  } | null;
}

/** Stops closest to `coords`, nearest first */
export async function fetchNearbyStops(
  coords: Coordinates,
  maxDistance = 800,
  maxResults = 8,
): Promise<NearbyStop[]> {
  const data = await enturGraphql<NearbyStopsData>(
    JOURNEY_PLANNER_URL,
    NEARBY_STOPS_QUERY,
    {
      lat: coords.latitude,
      lon: coords.longitude,
      maxDistance,
      maxResults,
    },
    8_000,
  );
  const edges = data.nearest?.edges ?? [];
  const seen = new Set<string>();
  const stops: NearbyStop[] = [];
  for (const edge of edges) {
    const place = edge.node.place;
    if (
      !place?.id ||
      !place.name ||
      place.latitude == null ||
      place.longitude == null ||
      seen.has(place.id)
    ) {
      continue;
    }
    seen.add(place.id);
    stops.push({
      id: place.id,
      name: place.name,
      locality: null,
      distance: Math.round(edge.node.distance),
      latitude: place.latitude,
      longitude: place.longitude,
    });
  }
  return stops;
}

const DEPARTURES_QUERY = `
query Departures($id: String!) {
  stopPlace(id: $id) {
    name
    latitude
    quays {
      id
      publicCode
      description
      estimatedCalls(
        numberOfDepartures: 20
        timeRange: 10800
        arrivalDeparture: departures
        includeCancelledTrips: true
      ) {
        stopPositionInPattern
        date
        realtime
        cancellation
        aimedArrivalTime
        expectedArrivalTime
        expectedDepartureTime
        destinationDisplay { frontText }
        serviceJourney {
          id
          line { id publicCode transportMode transportSubmode presentation { colour } }
        }
        situations {
          id
          summary { value language }
          description { value language }
        }
      }
    }
  }
}`;

interface DeparturesData {
  stopPlace: {
    name: string;
    latitude: number | null;
    quays: {
      id: string;
      publicCode: string | null;
      description: string | null;
      estimatedCalls: {
        stopPositionInPattern: number;
        date: string;
        realtime: boolean;
        cancellation: boolean;
        aimedArrivalTime: string;
        expectedArrivalTime: string;
        expectedDepartureTime: string;
        destinationDisplay: { frontText: string } | null;
        serviceJourney: {
          id: string;
          line: LineInfo & {
            publicCode: string | null;
            transportMode: string;
          };
        };
        situations?: RawSituation[] | null;
      }[];
    }[];
  } | null;
}

/** How many places its buses go to are named for a part of a stop */
const TOWARDS_MAX = 3;

/**
 * The next departures from each part of a stop: its platforms, or the sides
 * of the road. Parts no buses leave from are left out.
 */
export async function fetchDepartures(stopId: string) {
  const { stopPlace } = await enturGraphql<DeparturesData>(
    JOURNEY_PLANNER_URL,
    DEPARTURES_QUERY,
    { id: stopId },
    10_000,
  );
  if (!stopPlace) throw new Error("The stop doesn't exist any more");
  const { latitude } = stopPlace;
  const place = latitude === null ? null : { latitude };
  const hasPlatforms = stopPlace.quays.length > 1;
  const allRawSituations: RawSituation[] = [];
  const quays = stopPlace.quays
    .filter((quay) => quay.estimatedCalls.length > 0)
    .map((quay): StopQuay => {
      const platform = hasPlatforms ? quay.publicCode || null : null;
      const departures = quay.estimatedCalls.map((call): Departure => {
        if (call.situations) allRawSituations.push(...call.situations);
        return {
          journeyId: call.serviceJourney.id,
          date: call.date,
          stopPosition: call.stopPositionInPattern,
          line: call.serviceJourney.line.publicCode ?? "?",
          mode: call.serviceJourney.line.transportMode,
          look: lookOf(call.serviceJourney.line, place),
          destination: call.destinationDisplay?.frontText ?? "",
          quayId: quay.id,
          platform,
          aimedArrival: new Date(call.aimedArrivalTime),
          expectedArrival: new Date(call.expectedArrivalTime),
          expectedDeparture: new Date(call.expectedDepartureTime),
          realtime: call.realtime,
          cancelled: call.cancellation,
          situations: parseSituations(call.situations),
        };
      });
      // "Lohove via sentrum" goes towards Lohove
      const counts = new Map<string, number>();
      for (const departure of departures) {
        const place = departure.destination.split(" via ")[0].trim();
        if (place) counts.set(place, (counts.get(place) ?? 0) + 1);
      }
      const towards = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, TOWARDS_MAX)
        .map(([place]) => place);
      return {
        id: quay.id,
        platform,
        description: quay.description?.trim() || null,
        towards,
        departures,
      };
    })
    .sort(
      (a, b) =>
        (a.platform ?? "").localeCompare(b.platform ?? "", "nb", {
          numeric: true,
        }) || a.id.localeCompare(b.id),
    );
  return {
    name: stopPlace.name,
    quays,
    situations: parseSituations(allRawSituations),
  };
}

const TRIP_QUERY = `
query Trip($id: String!, $date: Date!) {
  serviceJourney(id: $id) {
    line { id publicCode transportMode transportSubmode presentation { colour } }
    estimatedCalls(date: $date) {
      stopPositionInPattern
      realtime
      cancellation
      aimedArrivalTime
      aimedDepartureTime
      expectedArrivalTime
      expectedDepartureTime
      actualArrivalTime
      actualDepartureTime
      quay {
        id
        name
        publicCode
        latitude
        longitude
        stopPlace { quays { id } }
      }
      situations {
        id
        summary { value language }
        description { value language }
      }
    }
  }
}`;

interface TripData {
  serviceJourney: {
    line:
      | (LineInfo & { publicCode: string | null; transportMode: string })
      | null;
    estimatedCalls: {
      stopPositionInPattern: number;
      realtime: boolean;
      cancellation: boolean;
      aimedArrivalTime: string;
      aimedDepartureTime?: string | null;
      expectedArrivalTime: string;
      expectedDepartureTime: string;
      actualArrivalTime: string | null;
      actualDepartureTime: string | null;
      quay: {
        id: string;
        name: string;
        publicCode?: string | null;
        latitude: number | null;
        longitude: number | null;
        stopPlace?: { quays: { id: string }[] | null } | null;
      };
      situations?: RawSituation[] | null;
    }[];
  } | null;
}

/** A trip's line, and every stop of it with real-time times */
export interface TripInfo {
  /** Like "3" */
  line: string;
  /** Like "bus", "tram", or "rail" */
  mode: string;
  /** Entur's id of the line, like "RUT:Line:81" */
  lineRef: string | null;
  /** Its colours */
  look: TransportLook;
  calls: TripCall[];
}

export async function fetchTripInfo(
  journeyId: string,
  date: string,
): Promise<TripInfo> {
  const { serviceJourney } = await enturGraphql<TripData>(
    JOURNEY_PLANNER_URL,
    TRIP_QUERY,
    { id: journeyId, date },
    10_000,
  );
  if (!serviceJourney) throw new Error("The trip doesn't exist any more");
  const firstLatitude = serviceJourney.estimatedCalls.find(
    (call) => call.quay.latitude !== null,
  )?.quay.latitude as number | undefined;
  return {
    line: serviceJourney.line?.publicCode ?? "?",
    mode: serviceJourney.line?.transportMode ?? "bus",
    lineRef: serviceJourney.line?.id ?? null,
    look: lookOf(
      serviceJourney.line ?? { id: journeyId },
      firstLatitude === undefined ? null : { latitude: firstLatitude },
    ),
    calls: serviceJourney.estimatedCalls.map((call) => {
      const hasPlatforms = (call.quay.stopPlace?.quays?.length ?? 0) > 1;
      return {
        position: call.stopPositionInPattern,
        quayId: call.quay.id,
        name: call.quay.name,
        platform: hasPlatforms ? call.quay.publicCode || null : null,
        latitude: call.quay.latitude,
        longitude: call.quay.longitude,
        aimedArrival: new Date(call.aimedArrivalTime),
        aimedDeparture: new Date(
          call.aimedDepartureTime ?? call.aimedArrivalTime,
        ),
        expectedArrival: new Date(call.expectedArrivalTime),
        expectedDeparture: new Date(call.expectedDepartureTime),
        actualArrival: call.actualArrivalTime
          ? new Date(call.actualArrivalTime)
          : null,
        actualDeparture: call.actualDepartureTime
          ? new Date(call.actualDepartureTime)
          : null,
        realtime: call.realtime,
        cancelled: call.cancellation,
        situations: parseSituations(call.situations),
      };
    }),
  };
}

/** Every stop of a trip, with real-time times */
export async function fetchTrip(
  journeyId: string,
  date: string,
): Promise<TripCall[]> {
  return (await fetchTripInfo(journeyId, date)).calls;
}

const ROUTE_QUERY = `
query Route($id: String!) {
  serviceJourney(id: $id) {
    pointsOnLink { points }
  }
}`;

/**
 * The road a trip follows, from its first stop to its last, as an encoded
 * polyline. Null when Entur doesn't have it.
 */
export async function fetchRoute(journeyId: string): Promise<string | null> {
  const { serviceJourney } = await enturGraphql<{
    serviceJourney: { pointsOnLink: { points: string | null } | null } | null;
  }>(JOURNEY_PLANNER_URL, ROUTE_QUERY, { id: journeyId }, 8_000);
  return serviceJourney?.pointsOnLink?.points ?? null;
}

const VEHICLE_QUERY = `
query Vehicle($codespace: String!, $id: String!) {
  vehicles(codespaceId: $codespace, serviceJourneyId: $id) {
    lastUpdated
    bearing
    delay
    location { latitude longitude }
    progressBetweenStops { percentage }
    monitoredCall { order vehicleAtStop stopPointRef }
    serviceJourney { date }
  }
}`;

const ACTIVE_VEHICLES_QUERY = `
query Vehicles($codespace: String!) {
  vehicles(codespaceId: $codespace) {
    lastUpdated
    bearing
    delay
    location { latitude longitude }
    progressBetweenStops { percentage }
    monitoredCall { order vehicleAtStop stopPointRef }
    line { lineRef publicCode }
    serviceJourney { id date }
  }
}`;

interface VehicleData {
  vehicles: {
    lastUpdated: string;
    bearing?: number | null;
    delay?: number | null;
    location: { latitude: number; longitude: number };
    progressBetweenStops: { percentage: number | null } | null;
    monitoredCall: {
      order: number | null;
      vehicleAtStop: boolean | null;
      stopPointRef?: string | null;
    } | null;
    line?: { lineRef?: string | null; publicCode?: string | null } | null;
    serviceJourney: { id?: string | null; date: string | null } | null;
  }[];
}

function toVehiclePosition(
  vehicle: VehicleData["vehicles"][number],
  requireCall = true,
): VehiclePosition | null {
  if (requireCall && !vehicle.monitoredCall) return null;
  const order = vehicle.monitoredCall?.order;
  const stopPointRef = vehicle.monitoredCall?.stopPointRef ?? null;
  if (requireCall && order == null && !stopPointRef) return null;
  const percentage = vehicle.progressBetweenStops?.percentage;
  return {
    // Counted from 1; -1 when order is omitted and only stopPointRef/GPS is known
    lastStopPosition: order != null ? order - 1 : -1,
    stopPointRef,
    atStop: vehicle.monitoredCall?.vehicleAtStop ?? false,
    progressToNext:
      percentage == null ? null : Math.max(0, Math.min(1, percentage / 100)),
    latitude: vehicle.location.latitude,
    longitude: vehicle.location.longitude,
    bearing:
      vehicle.bearing != null && Number.isFinite(vehicle.bearing)
        ? vehicle.bearing
        : null,
    delaySeconds:
      vehicle.delay != null && Number.isFinite(vehicle.delay)
        ? vehicle.delay
        : null,
    updatedAt: new Date(vehicle.lastUpdated),
  };
}

/**
 * Where the bus running the trip is, or null before it has started, after it
 * has finished, or when it doesn't send its position.
 */
export async function fetchVehicle(
  journeyId: string,
  date: string,
): Promise<VehiclePosition | null> {
  const position =
    regionOf(journeyId) === "ruter"
      ? await fetchRuterVehicle(journeyId, date)
      : await fetchEnturVehicle(journeyId, date);
  if (
    !position ||
    Date.now() - position.updatedAt.getTime() > VEHICLE_MAX_AGE_MS
  ) {
    return null;
  }
  return position;
}

async function fetchEnturVehicle(
  journeyId: string,
  date: string,
): Promise<VehiclePosition | null> {
  // Like "ATB" in "ATB:ServiceJourney:3_..."
  const codespace = codespaceOf(journeyId);
  const { vehicles } = await enturGraphql<VehicleData>(
    VEHICLES_URL,
    VEHICLE_QUERY,
    {
      codespace,
      id: journeyId,
    },
    5_000,
  );
  const vehicle = vehicles
    .filter(
      (candidate) =>
        candidate.monitoredCall &&
        // The same trip runs every day
        (!candidate.serviceJourney?.date ||
          candidate.serviceJourney.date === date),
    )
    .sort((a, b) => Date.parse(b.lastUpdated) - Date.parse(a.lastUpdated))[0];
  return vehicle ? toVehiclePosition(vehicle, true) : null;
}

/**
 * Every vehicle a codespace has out right now, which is a small response for
 * one city. Used to see which bus you're on when it isn't the one planned.
 */
export async function fetchActiveVehicles(
  codespaceId: string,
): Promise<ActiveVehicle[]> {
  const { vehicles } = await enturGraphql<VehicleData>(
    VEHICLES_URL,
    ACTIVE_VEHICLES_QUERY,
    { codespace: codespaceId },
    8_000,
  );
  return vehicles.flatMap((vehicle) => {
    const position = toVehiclePosition(vehicle, false);
    const journeyId = vehicle.serviceJourney?.id;
    if (!position || !journeyId) return [];
    return [
      {
        ...position,
        journeyId,
        date: vehicle.serviceJourney?.date ?? null,
        line: vehicle.line?.publicCode ?? null,
        lineRef: vehicle.line?.lineRef ?? null,
      },
    ];
  });
}

const QUAY_CALLS_QUERY = `
query QuayCalls($ids: [String!]!, $startTime: DateTime!, $timeRange: Int!) {
  quays(ids: $ids) {
    id
    estimatedCalls(
      startTime: $startTime
      timeRange: $timeRange
      numberOfDepartures: 25
      includeCancelledTrips: true
    ) {
      realtime
      cancellation
      aimedArrivalTime
      aimedDepartureTime
      expectedArrivalTime
      expectedDepartureTime
      actualArrivalTime
      actualDepartureTime
      serviceJourney { id line { publicCode } }
    }
  }
}`;

interface QuayCallsData {
  quays: (
    | {
        id: string;
        estimatedCalls: {
          realtime: boolean;
          cancellation: boolean;
          aimedArrivalTime: string;
          aimedDepartureTime: string;
          expectedArrivalTime: string;
          expectedDepartureTime: string;
          actualArrivalTime: string | null;
          actualDepartureTime: string | null;
          serviceJourney: {
            id: string;
            line: { publicCode: string | null } | null;
          };
        }[];
      }
    | null
  )[];
}

/**
 * Recent and upcoming bus calls across a set of quays in a single query.
 * Used to measure live bus-only travel times along a corridor (automatically
 * respecting dedicated bus lanes).
 */
export async function fetchQuayCalls(
  quayIds: string[],
  startTimeMs: number,
  timeRangeSeconds = 1800,
): Promise<Map<string, QuayCall[]>> {
  const uniqueIds = [...new Set(quayIds)].slice(0, 15);
  const byQuay = new Map<string, QuayCall[]>();
  if (uniqueIds.length === 0) return byQuay;
  const { quays } = await enturGraphql<QuayCallsData>(
    JOURNEY_PLANNER_URL,
    QUAY_CALLS_QUERY,
    {
      ids: uniqueIds,
      startTime: new Date(startTimeMs).toISOString(),
      timeRange: timeRangeSeconds,
    },
    8_000,
  );
  for (const quay of quays) {
    if (!quay) continue;
    byQuay.set(
      quay.id,
      quay.estimatedCalls.map((call) => ({
        quayId: quay.id,
        journeyId: call.serviceJourney.id,
        line: call.serviceJourney.line?.publicCode ?? null,
        aimedArrival: new Date(call.aimedArrivalTime),
        aimedDeparture: new Date(call.aimedDepartureTime),
        expectedArrival: new Date(call.expectedArrivalTime),
        expectedDeparture: new Date(call.expectedDepartureTime),
        actualArrival: call.actualArrivalTime
          ? new Date(call.actualArrivalTime)
          : null,
        actualDeparture: call.actualDepartureTime
          ? new Date(call.actualDepartureTime)
          : null,
        realtime: call.realtime,
        cancelled: call.cancellation,
      })),
    );
  }
  return byQuay;
}

export type BusStatus =
  /** Hasn't passed the stop before yours yet */
  | "coming"
  /** On its way from the stop before yours */
  | "approaching"
  /** Standing at your stop */
  | "here"
  /** Has left your stop */
  | "departed"
  | "cancelled";

export interface BusProgress {
  status: BusStatus;
  /** Your stop */
  stop: TripCall;
  /** The stop before yours, null when the trip starts at yours */
  previousStop: TripCall | null;
  /** The last stop the bus has passed, or is at, null before it has started */
  lastPassed: TripCall | null;
  /** Whether the bus is standing at `lastPassed` */
  atLastPassed: boolean;
  /** How many more stops it gets to, counting yours. 0 once it's there */
  stopsAway: number;
  /**
   * When the progress bar from the stop before yours to yours starts and ends
   * filling up, in ms. Worked out so it's at the right place now, and keeps
   * moving when nothing has been fetched for a while, like on the Lock Screen.
   */
  segment: { start: number; end: number } | null;
  /** Whether the bus sends its position, otherwise the times are used */
  hasPosition: boolean;
  realtime: boolean;
  /** Whether only the timetable is known, with no position or real-time times */
  noLive: boolean;
}

/**
 * 0-1, how far a vehicle has come between two stops, going by how far it is
 * from each of them. Null when it isn't known where they are.
 */
function fractionBetween(
  from: TripCall,
  to: TripCall,
  vehicle: Coordinates,
): number | null {
  if (from.latitude === null || from.longitude === null) return null;
  if (to.latitude === null || to.longitude === null) return null;
  const { latitude, longitude } = from;
  const behind = metresBetween({ latitude, longitude }, vehicle);
  const ahead = metresBetween(vehicle, {
    latitude: to.latitude,
    longitude: to.longitude,
  });
  return behind + ahead > 0 ? behind / (behind + ahead) : null;
}

/** When the bus left a stop, or should leave it */
const departedAt = (call: TripCall) =>
  call.actualDeparture ?? call.expectedDeparture;

/**
 * Resolves a vehicle's stop index in `calls`, preferring `stopPointRef` match
 * when `monitoredCall.order` is missing or out of sync with `stopPositionInPattern`.
 */
export function resolveVehicleStopPosition(
  calls: TripCall[],
  vehicle: VehiclePosition,
): number {
  const raw = vehicle.lastStopPosition;
  if (vehicle.stopPointRef) {
    const matches = calls.filter((call) => call.quayId === vehicle.stopPointRef);
    if (matches.length === 1) return matches[0].position;
    if (matches.length > 1) {
      if (raw >= 0) {
        return matches.reduce((best, call) =>
          Math.abs(call.position - raw) < Math.abs(best.position - raw)
            ? call
            : best,
        ).position;
      }
      // Prefer the latest stop that has already been visited/expected
      return matches[0].position;
    }
  }
  return raw;
}

/**
 * Works out how far a bus has come, towards the stop at `stopPosition`.
 * The bus's position is used when there is one, and the stop times, which
 * say when it has passed each stop, otherwise.
 */
export function getBusProgress(
  calls: TripCall[],
  stopPosition: number,
  vehicle: VehiclePosition | null,
  now = Date.now(),
): BusProgress | null {
  const stop = calls.find((call) => call.position === stopPosition);
  if (!stop) return null;
  const previousStop =
    calls.filter((call) => call.position < stopPosition).at(-1) ?? null;
  const realtime = stop.realtime;
  const vehicleStopPos = vehicle
    ? resolveVehicleStopPosition(calls, vehicle)
    : -1;
  const hasPosition = vehicle !== null && vehicleStopPos >= 0;
  const noLive =
    !realtime &&
    !hasPosition &&
    stop.actualArrival === null &&
    stop.actualDeparture === null;

  // The stops it has got to. A bus can be ahead of its GPS, or the other way
  // round, so whichever has got furthest wins.
  let passedPosition = -1;
  let atStop = false;
  let confirmedDepartedAtPassed = false;
  for (const call of calls) {
    const hasPassed =
      call.actualArrival !== null ||
      call.actualDeparture !== null ||
      // Without real-time data or live GPS, the timetable is all there is
      (!call.realtime &&
        !hasPosition &&
        departedAt(call).getTime() +
          (noLive && call.position >= stopPosition ? NO_LIVE_GRACE_MS : 0) <=
          now);
    if (hasPassed && call.position > passedPosition) {
      passedPosition = call.position;
      atStop = call.actualDeparture === null && call.actualArrival !== null;
      confirmedDepartedAtPassed = call.actualDeparture !== null;
    }
  }
  if (vehicle && vehicleStopPos >= 0) {
    if (vehicleStopPos > passedPosition) {
      // Its GPS is ahead of the stop times
      atStop = vehicle.atStop;
      passedPosition = vehicleStopPos;
    } else if (
      vehicleStopPos === passedPosition &&
      !confirmedDepartedAtPassed
    ) {
      // Only update atStop if stop times haven't already confirmed departure
      atStop = vehicle.atStop;
    }
  }
  const lastPassed =
    calls.filter((call) => call.position <= passedPosition).at(-1) ?? null;
  const stopsAway = calls.filter(
    (call) => call.position > passedPosition && call.position <= stopPosition,
  ).length;

  const base = {
    stop,
    previousStop,
    lastPassed,
    atLastPassed: atStop,
    stopsAway,
    hasPosition,
    realtime,
    noLive,
  };
  const arrival = stop.expectedArrival.getTime();

  if (stop.cancelled) {
    return { ...base, status: "cancelled", segment: null };
  }
  // Without live data, the bus may be running late, so it's followed for a
  // little while after its timetable time before it's given up on
  const isLateWithoutData =
    noLive && now >= stop.expectedDeparture.getTime() + NO_LIVE_GRACE_MS;
  if (passedPosition === stopPosition && atStop) {
    return { ...base, status: "here", stopsAway: 0, segment: null };
  }
  if (passedPosition >= stopPosition || isLateWithoutData) {
    return { ...base, status: "departed", stopsAway: 0, segment: null };
  }
  if (!previousStop) {
    // Starts at your stop, so there's nothing to fill up
    return { ...base, status: "coming", segment: null };
  }
  if (passedPosition < previousStop.position || atStop) {
    // Fills up once it's expected to leave the stop before yours, which can't
    // be in the past while it's still on its way or standing at the stop
    const start = Math.max(departedAt(previousStop).getTime(), now);
    return {
      ...base,
      status: passedPosition < previousStop.position ? "coming" : "approaching",
      segment: { start, end: Math.max(arrival, start) },
    };
  }

  // Between the stop before yours and yours
  let fraction: number;
  if (vehicle && vehicleStopPos === previousStop.position) {
    // Not everyone sends how far it has come
    fraction =
      vehicle.progressToNext ??
      fractionBetween(previousStop, stop, vehicle) ??
      0;
  } else {
    const start = departedAt(previousStop).getTime();
    fraction = arrival > start ? (now - start) / (arrival - start) : 1;
  }
  fraction = Math.max(0, Math.min(0.99, fraction));
  if (arrival <= now) {
    // Later than the times say, so it waits almost full
    return {
      ...base,
      status: "approaching",
      segment: { start: now - 99_000, end: now + 1_000 },
    };
  }
  // So that it's at `fraction` now, and full when the bus is expected
  const start = now - (fraction * (arrival - now)) / (1 - fraction);
  return { ...base, status: "approaching", segment: { start, end: arrival } };
}

/** 0-1, how full the progress bar is at `now` */
export function getSegmentFraction(
  segment: BusProgress["segment"],
  now = Date.now(),
) {
  if (!segment) return 0;
  if (segment.end <= segment.start) return now >= segment.end ? 1 : 0;
  return Math.max(
    0,
    Math.min(1, (now - segment.start) / (segment.end - segment.start)),
  );
}

/** Like "Passed Nidarosdomen · 3 stops away", the same as on the Lock Screen */
export function busStatusText(progress: BusProgress) {
  const { stop, lastPassed } = progress;
  switch (progress.status) {
    case "here":
      return `At ${stop.name} now`;
    case "departed":
      return `Has left ${stop.name}`;
    case "cancelled":
      return "The trip is cancelled";
    default: {
      if (!lastPassed) return "Hasn't started yet";
      const place = progress.atLastPassed
        ? `At ${lastPassed.name}`
        : `Passed ${lastPassed.name}`;
      if (progress.stopsAway <= 1) return `${place} · Your stop is next`;
      return `${place} · ${progress.stopsAway} stops away`;
    }
  }
}
