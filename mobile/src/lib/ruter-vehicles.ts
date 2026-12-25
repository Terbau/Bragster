/**
 * Where Ruter's buses and trams are. Ruter only sends Entur the times, so
 * this comes from the live stream behind Ruter's own app.
 *
 * It isn't an official API, and can stop working at any time. Everything here
 * then says it doesn't know where the vehicle is, and the stop times are used
 * instead, the same as for the metro, which isn't in the stream.
 *
 * The stream is a GraphQL subscription for one trip at a time, with a position
 * every second. It's asked like `fetchVehicle` though, every few seconds, so
 * trips are listened to for as long as they're asked about.
 */

import {
  type Coordinates,
  enturGraphql,
  JOURNEY_PLANNER_URL,
  metresBetween,
} from "./bus-utils";
import type { ActiveVehicle, VehiclePosition } from "./entur";
import { regionOf } from "./regions";
import { type LineInfo, lookOf } from "./transport-colors";

const STREAM_URL = "wss://cosmo-router.transhub.io/graphql";
const PROTOCOL = "graphql-transport-ws";
/**
 * The stream only answers to a version of Ruter's app it knows. Once it stops
 * knowing this one it closes with `REFUSED_CODE`, and it has to be updated.
 */
const CLIENT = { "client-platform": "android", "client-version": "7.110.0" };
const REFUSED_CODE = 4403;

const POSITION_SUBSCRIPTION = `
subscription vehicleProgress($id: String!, $date: String!) {
  vehicleProgress(serviceJourneyId: $id, operatingDate: $date) {
    latitude
    longitude
    status
    atQuay
    serviceJourneyId
    stopPositionInJourney
  }
}`;

/** A trip is no longer listened to when it hasn't been asked about for this long */
const UNUSED_MS = 15 * 1000;
const CLEANUP_MS = 5 * 1000;
/** How long the first position of a trip is waited for. Many have none. */
const FIRST_WAIT_MS = 2 * 1000;
const FIRST_WAIT_NEARBY_MS = 1200;
/** Trips that haven't started are silent, so it's asked if it's still there */
const PING_AFTER_MS = 12 * 1000;
const DEAD_AFTER_MS = 30 * 1000;
const MAX_RETRY_MS = 60 * 1000;
const REFUSED_RETRY_MS = 60 * 60 * 1000;
/**
 * The stream says the same position again every second when it has no new one,
 * and not how old it is. Vehicles do stand still, like at a red light, but
 * after this long the position counts as being from when it last changed.
 */
const STILL_MS = 30 * 1000;

/** What the stream says about a trip */
export interface RuterProgress {
  latitude: number;
  longitude: number;
  status: string;
  /** Within about 50 metres of the stop, which can be before it stops there */
  atQuay: boolean;
  serviceJourneyId: string;
  /** From 0, like in Entur. The next stop, unless it's `atQuay`. */
  stopPositionInJourney: number;
}

interface Trip {
  /** What it's called in the stream */
  id: string;
  journeyId: string;
  date: string;
  /** When it was last asked about */
  usedAt: number;
  /** When it started being listened to, with the current connection */
  since: number;
  latest: RuterProgress | null;
  receivedAt: number;
  /** When the position last was another one */
  movedAt: number;
  /** Set when the stream has said there's nothing more to hear */
  isOver: boolean;
  /** Waiting for the first position */
  waiting: Set<() => void>;
}

const trips = new Map<string, Trip>();
let lastId = 0;
let socket: WebSocket | null = null;
/** Whether the connection has been accepted */
let isReady = false;
let heardAt = 0;
let pingedAt = 0;
let failures = 0;
let retryAt = 0;
let cleanup: ReturnType<typeof setInterval> | null = null;

/** Null when the trip hasn't started, or it isn't known where it is */
export function toRuterPosition(
  progress: RuterProgress,
  updatedAt: Date,
): VehiclePosition | null {
  const { latitude, longitude, status, stopPositionInJourney } = progress;
  let { atQuay } = progress;
  let lastStopPosition: number;
  switch (status) {
    case "AT_ORIGIN":
    case "COMPLETED":
      atQuay = true;
      lastStopPosition = stopPositionInJourney;
      break;
    case "IN_PROGRESS":
      lastStopPosition = atQuay
        ? stopPositionInJourney
        : stopPositionInJourney - 1;
      break;
    case "OFF_ROUTE":
      // On a detour, so the times say how far it has come
      atQuay = false;
      lastStopPosition = -1;
      break;
    default:
      // The vehicle can still be on the trip before this one
      return null;
  }
  return {
    lastStopPosition,
    atStop: atQuay,
    progressToNext: null,
    latitude,
    longitude,
    updatedAt,
  };
}

const send = (message: Record<string, unknown>) =>
  socket?.send(JSON.stringify(message));

const subscribe = (trip: Trip) =>
  send({
    id: trip.id,
    type: "subscribe",
    payload: {
      operationName: "vehicleProgress",
      query: POSITION_SUBSCRIPTION,
      variables: { id: trip.journeyId, date: trip.date },
    },
  });

function stopWaiting(trip: Trip) {
  for (const done of trip.waiting) done();
  trip.waiting.clear();
}

/** Closes the connection, so the next time a trip is asked about opens one */
function disconnect() {
  const closing = socket;
  socket = null;
  isReady = false;
  closing?.close();
}

function connectionFailed(code?: number) {
  disconnect();
  failures++;
  retryAt =
    Date.now() +
    (code === REFUSED_CODE
      ? REFUSED_RETRY_MS
      : Math.min(MAX_RETRY_MS, 1000 * 2 ** failures));
  for (const trip of trips.values()) stopWaiting(trip);
}

function handleMessage(data: unknown) {
  let message: {
    type?: string;
    id?: string;
    payload?: { data?: { vehicleProgress?: RuterProgress | null } | null };
  };
  try {
    message = JSON.parse(String(data));
  } catch {
    return;
  }
  const now = Date.now();
  heardAt = now;
  if (message.type === "ping") {
    send({ type: "pong" });
    return;
  }
  if (message.type === "connection_ack") {
    isReady = true;
    failures = 0;
    for (const trip of trips.values()) {
      trip.since = now;
      if (!trip.isOver) subscribe(trip);
    }
    return;
  }
  const trip = [...trips.values()].find((other) => other.id === message.id);
  if (!trip) return;
  if (message.type === "error" || message.type === "complete") {
    trip.isOver = true;
    stopWaiting(trip);
    return;
  }
  const progress = message.payload?.data?.vehicleProgress;
  if (
    message.type !== "next" ||
    progress?.serviceJourneyId !== trip.journeyId ||
    !Number.isFinite(progress.latitude) ||
    !Number.isFinite(progress.longitude) ||
    !Number.isInteger(progress.stopPositionInJourney)
  ) {
    return;
  }
  if (
    trip.latest?.latitude !== progress.latitude ||
    trip.latest.longitude !== progress.longitude
  ) {
    trip.movedAt = now;
  }
  trip.latest = progress;
  trip.receivedAt = now;
  stopWaiting(trip);
}

/** Opens the connection, or checks that the open one still works */
function connect() {
  const now = Date.now();
  if (socket) {
    // iOS can have closed it without a word while the app was paused
    if (now - heardAt > DEAD_AFTER_MS) disconnect();
    else {
      if (isReady && now - Math.max(heardAt, pingedAt) > PING_AFTER_MS) {
        pingedAt = now;
        send({ type: "ping" });
      }
      return;
    }
  }
  if (now < retryAt) return;
  heardAt = now;
  for (const trip of trips.values()) trip.since = now;
  let opened: WebSocket;
  try {
    opened = new WebSocket(STREAM_URL, [PROTOCOL]);
  } catch {
    connectionFailed();
    return;
  }
  socket = opened;
  opened.onopen = () => {
    if (socket === opened) send({ type: "connection_init", payload: CLIENT });
  };
  opened.onmessage = (event) => {
    if (socket === opened) handleMessage(event.data);
  };
  opened.onclose = (event) => {
    if (socket === opened) connectionFailed(event.code);
  };
}

/** Stops listening to trips nobody asks about, and disconnects after the last */
function removeUnused() {
  const now = Date.now();
  for (const [key, trip] of trips) {
    if (now - trip.usedAt <= UNUSED_MS) continue;
    trips.delete(key);
    stopWaiting(trip);
    if (isReady && !trip.isOver) send({ id: trip.id, type: "complete" });
  }
  if (trips.size > 0) return;
  disconnect();
  if (cleanup) clearInterval(cleanup);
  cleanup = null;
}

/**
 * Where the vehicle running one of Ruter's trips is. Null before it has
 * started, when it doesn't send its position, or when the stream can't be
 * reached. Only waits for a trip that has just started being asked about.
 */
export async function fetchRuterVehicle(
  journeyId: string,
  date: string,
  waitMs = FIRST_WAIT_MS,
): Promise<VehiclePosition | null> {
  const now = Date.now();
  const key = `${journeyId}/${date}`;
  let trip = trips.get(key);
  if (trip) {
    trip.usedAt = now;
  } else {
    trip = {
      id: String(++lastId),
      journeyId,
      date,
      usedAt: now,
      since: now,
      latest: null,
      receivedAt: 0,
      movedAt: 0,
      isOver: false,
      waiting: new Set(),
    };
    trips.set(key, trip);
    if (isReady) subscribe(trip);
  }
  cleanup ??= setInterval(removeUnused, CLEANUP_MS);
  connect();

  const { waiting, since } = trip;
  const left = since + waitMs - now;
  if (socket && !trip.isOver && trip.receivedAt < since && left > 0) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(done, left);
      waiting.add(done);
    });
  }

  if (!trip.latest) return null;
  const { receivedAt, movedAt } = trip;
  return toRuterPosition(
    trip.latest,
    new Date(receivedAt - movedAt > STILL_MS ? movedAt : receivedAt),
  );
}

/** How far around you trips are looked for, and how many are listened to */
const NEARBY_M = 350;
const MAX_NEARBY = 16;
/** The trips around you are found again after this long, or this far */
const NEARBY_TRIPS_MS = 20 * 1000;
const NEARBY_MOVED_M = 150;
/** Trips that were at a stop around you up to this long ago, or soon will be */
const NEARBY_BEFORE_MS = 3 * 60 * 1000;
const NEARBY_RANGE_S = 8 * 60;

const NEARBY_TRIPS_QUERY = `
query NearbyTrips(
  $south: Float!, $west: Float!, $north: Float!, $east: Float!
  $startTime: DateTime!, $timeRange: Int!
) {
  quaysByBbox(
    minimumLatitude: $south
    minimumLongitude: $west
    maximumLatitude: $north
    maximumLongitude: $east
    filterByInUse: true
  ) {
    estimatedCalls(
      startTime: $startTime
      timeRange: $timeRange
      numberOfDepartures: 12
    ) {
      date
      expectedDepartureTime
      serviceJourney {
        id
        line {
          id
          publicCode
          transportMode
          transportSubmode
          presentation { colour }
        }
      }
    }
  }
}`;

interface NearbyTripsData {
  quaysByBbox: {
    estimatedCalls: {
      date: string;
      expectedDepartureTime: string;
      serviceJourney: {
        id: string;
        line: LineInfo & { id: string; publicCode: string | null };
      };
    }[];
  }[];
}

/** A trip to find the vehicle of */
export type NearbyTrip = Pick<
  ActiveVehicle,
  "journeyId" | "line" | "lineRef" | "look"
> & { date: string };

let nearby: { at: number; place: Coordinates; trips: NearbyTrip[] } | null =
  null;

async function fetchNearbyTrips(place: Coordinates): Promise<NearbyTrip[]> {
  const now = Date.now();
  if (
    nearby &&
    now - nearby.at < NEARBY_TRIPS_MS &&
    metresBetween(nearby.place, place) < NEARBY_MOVED_M
  ) {
    return nearby.trips;
  }
  const { latitude, longitude } = place;
  const dLat = NEARBY_M / 110_574;
  const dLon = NEARBY_M / (111_320 * Math.cos((latitude * Math.PI) / 180));
  const { quaysByBbox } = await enturGraphql<NearbyTripsData>(
    JOURNEY_PLANNER_URL,
    NEARBY_TRIPS_QUERY,
    {
      south: latitude - dLat,
      west: longitude - dLon,
      north: latitude + dLat,
      east: longitude + dLon,
      startTime: new Date(now - NEARBY_BEFORE_MS).toISOString(),
      timeRange: NEARBY_RANGE_S,
    },
    8_000,
  );
  // The ones at a stop around here closest to now are the likeliest
  const fromNow = (call: { expectedDepartureTime: string }) =>
    Math.abs(Date.parse(call.expectedDepartureTime) - now);
  const found = new Map<string, NearbyTrip>();
  for (const call of quaysByBbox
    .flatMap((quay) => quay.estimatedCalls)
    .sort((a, b) => fromNow(a) - fromNow(b))) {
    const { id, line } = call.serviceJourney;
    if (regionOf(id) !== "ruter" || line.transportMode === "metro") continue;
    if (found.has(id) || found.size >= MAX_NEARBY) continue;
    found.set(id, {
      journeyId: id,
      date: call.date,
      line: line.publicCode,
      lineRef: line.id,
      look: lookOf(line, place),
    });
  }
  nearby = { at: now, place, trips: [...found.values()] };
  return nearby.trips;
}

/**
 * Ruter's buses and trams around a place. The stream can't be asked for all of
 * them, so it's the ones that by their times are at a stop near it about now.
 * `own` is always with them, as the others are compared to it.
 */
export async function fetchRuterVehiclesNear(
  place: Coordinates,
  own: NearbyTrip | null,
): Promise<ActiveVehicle[]> {
  const around: NearbyTrip[] = await fetchNearbyTrips(place);
  const isOwnKnown =
    !own ||
    regionOf(own.journeyId) !== "ruter" ||
    around.some((trip) => trip.journeyId === own.journeyId);
  const all = isOwnKnown ? around : [...around, own];
  const vehicles = await Promise.all(
    all.map(async (trip) => {
      const position = await fetchRuterVehicle(
        trip.journeyId,
        trip.date,
        FIRST_WAIT_NEARBY_MS,
      );
      return position && { ...position, ...trip };
    }),
  );
  return vehicles.filter((vehicle) => vehicle !== null);
}
