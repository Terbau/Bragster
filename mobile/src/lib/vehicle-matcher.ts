import { type Coordinates, metresBetween } from "./bus-utils";
import type { ActiveVehicle } from "./entur";

/**
 * Multi-candidate, motion-aware vehicle matching.
 *
 * Replaces fragile single-point nearest-bus checks with a sliding-window
 * tracker that uses user speed, heading, and bearing-projected bus positions
 * so opposite-direction buses and convoy jitter don't cause false matches or
 * missed detections — whether the user is walking, waiting, or falsely locked
 * onto the wrong bus.
 */

export const MAX_ACCURACY_M = 65;
/** Ignore GPS fixes older than this for automatic state transitions */
export const MAX_LOCATION_AGE_MS = 20 * 1000;
/** Keep user GPS track points for this long */
const TRACK_WINDOW_MS = 60 * 1000;
const MAX_TRACK_POINTS = 30;
/** Window over which user speed & heading are estimated */
const MOTION_WINDOW_MS = 25 * 1000;
/** Vehicle positions older than this aren't used for matching */
export const MATCH_VEHICLE_MAX_AGE_MS = 45 * 1000;
/** Keep candidate vehicle observations for this long */
const OBS_WINDOW_MS = 45 * 1000;
/** Candidate must have been observed within this recency to win */
const OBS_FRESH_MS = 12 * 1000;
/** Time span a candidate must stay correlated with you before adopting */
export const CONFIRM_SPAN_MS = 8 * 1000;
/** Longer span before overriding a bus we already think you're riding */
export const OVERRIDE_CONFIRM_SPAN_MS = 10 * 1000;

export interface TrackPoint extends Coordinates {
  accuracy: number;
  timestamp: number;
  speed?: number | null;
  course?: number | null;
}

export interface UserMotion {
  /** Estimated ground speed in m/s */
  speedMps: number;
  /** Direction of travel in degrees clockwise from north (0-360), null if stationary */
  heading: number | null;
  /** Net displacement over the motion window in metres */
  displacementM: number;
  /** True when clearly moving (walking or faster) */
  isMoving: boolean;
  /** True when moving at motor-vehicle speed (clearly not walking) */
  isTransitSpeed: boolean;
  /** Where the user was at the start of the motion window (useful to infer boarding stop) */
  origin: Coordinates | null;
}

export interface VehicleObservation {
  at: number;
  distance: number;
  headingDiff: number | null;
  vehicle: ActiveVehicle;
}

export interface VehicleCandidate {
  journeyId: string;
  date: string;
  vehicle: ActiveVehicle;
  observations: number;
  spanMs: number;
  medianDistance: number;
  latestDistance: number;
  avgHeadingDiff: number | null;
  /** Lower is better */
  score: number;
}

export interface VehicleTracker {
  observations: Map<string, VehicleObservation[]>;
  lastPositions: Map<
    string,
    { latitude: number; longitude: number; at: number; heading: number | null }
  >;
}

export function createVehicleTracker(): VehicleTracker {
  return {
    observations: new Map(),
    lastPositions: new Map(),
  };
}

export function resetVehicleTracker(tracker: VehicleTracker) {
  tracker.observations.clear();
  tracker.lastPositions.clear();
}

/** True when a GPS fix is both accurate and fresh enough for automatic transitions */
export function isFreshAccurateLocation(
  location: TrackPoint | null | undefined,
  now: number,
  maxAgeMs = MAX_LOCATION_AGE_MS,
): location is TrackPoint {
  if (!location) return false;
  if (location.accuracy > MAX_ACCURACY_M) return false;
  const age = now - location.timestamp;
  return age >= -10_000 && age <= maxAgeMs;
}

/** Appends a GPS fix to the sliding track window, pruning stale points */
export function pushTrackPoint(
  track: TrackPoint[],
  location: TrackPoint,
  now: number,
): TrackPoint[] {
  const cutoff = now - TRACK_WINDOW_MS;
  const fresh = track.filter((pt) => pt.timestamp >= cutoff);
  if (location.accuracy > MAX_ACCURACY_M || now - location.timestamp > MAX_LOCATION_AGE_MS) {
    return fresh;
  }
  const last = fresh.at(-1);
  if (
    last &&
    location.timestamp <= last.timestamp &&
    metresBetween(last, location) < 1
  ) {
    return fresh;
  }
  return [...fresh, location].slice(-MAX_TRACK_POINTS);
}

/** Forward azimuth from `a` to `b` in degrees clockwise from north [0, 360) */
export function bearingBetween(a: Coordinates, b: Coordinates): number {
  const rad = Math.PI / 180;
  const lat1 = a.latitude * rad;
  const lat2 = b.latitude * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Minimal angle between two bearings in degrees [0, 180] */
export function angleDiffDeg(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return Math.min(180, diff);
}

/** Projects `origin` along `bearingDeg` by `distanceM` metres (flat-earth city approximation) */
export function projectPoint(
  origin: Coordinates,
  bearingDeg: number,
  distanceM: number,
): Coordinates {
  const rad = (bearingDeg * Math.PI) / 180;
  const dNorth = distanceM * Math.cos(rad);
  const dEast = distanceM * Math.sin(rad);
  const metresPerLon =
    111_320 * Math.cos((origin.latitude * Math.PI) / 180);
  return {
    latitude: origin.latitude + dNorth / 110_574,
    longitude: origin.longitude + dEast / Math.max(1, metresPerLon),
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Classifies the user's current motion (speed, heading, transit vs walk) from recent GPS fixes */
export function analyzeMotion(track: TrackPoint[], now: number): UserMotion {
  const recent = track.filter(
    (pt) => now - pt.timestamp <= MOTION_WINDOW_MS && pt.accuracy <= MAX_ACCURACY_M,
  );
  if (recent.length === 0) {
    return {
      speedMps: 0,
      heading: null,
      displacementM: 0,
      isMoving: false,
      isTransitSpeed: false,
      origin: null,
    };
  }
  const oldest = recent[0];
  const newest = recent[recent.length - 1];
  const displacementM = metresBetween(oldest, newest);
  const spanSec = (newest.timestamp - oldest.timestamp) / 1000;
  const displacementSpeed = spanSec >= 3 ? displacementM / spanSec : 0;

  // Also check recent reported GPS speeds (last 12s)
  const freshSpeeds = recent
    .filter(
      (pt) =>
        now - pt.timestamp <= 12_000 &&
        pt.speed != null &&
        Number.isFinite(pt.speed) &&
        pt.speed >= 0,
    )
    .map((pt) => pt.speed as number);
  const gpsSpeed = freshSpeeds.length > 0 ? median(freshSpeeds) : null;

  const speedMps =
    gpsSpeed !== null && (displacementM >= 20 || spanSec < 3)
      ? Math.max(displacementSpeed, gpsSpeed)
      : displacementSpeed;

  let heading: number | null = null;
  if (displacementM >= 25) {
    heading = bearingBetween(oldest, newest);
  } else if (
    newest.course != null &&
    Number.isFinite(newest.course) &&
    newest.course >= 0 &&
    (newest.speed ?? 0) >= 2
  ) {
    heading = newest.course;
  }

  const isTransitSpeed =
    (speedMps >= 4.2 && (displacementM >= 55 || (gpsSpeed ?? 0) >= 5.5 && displacementM >= 20)) ||
    (spanSec > 0 && spanSec <= 25 && displacementM >= 120);
  const isMoving = displacementM >= 25 || (gpsSpeed ?? 0) >= 1.5;

  return {
    speedMps,
    heading,
    displacementM,
    isMoving,
    isTransitSpeed,
    origin: { latitude: oldest.latitude, longitude: oldest.longitude },
  };
}

/**
 * Computes effective distance from user to a bus, compensating for SIRI-VM GPS
 * age by projecting the bus conservatively along its heading (taking the closer
 * of raw and projected so stopped buses aren't penalized).
 */
export function effectiveVehicleDistance(
  location: Coordinates,
  vehicle: ActiveVehicle,
  vehicleHeading: number | null,
  ageMs: number,
): number {
  const raw = metresBetween(location, vehicle);
  if (vehicle.atStop || vehicleHeading === null || ageMs <= 1_000) return raw;
  const ageSec = Math.max(0, Math.min(35, ageMs / 1000));
  const projSlow = projectPoint(vehicle, vehicleHeading, Math.min(180, ageSec * 6));
  const projMed = projectPoint(vehicle, vehicleHeading, Math.min(260, ageSec * 10));
  return Math.min(raw, metresBetween(location, projSlow), metresBetween(location, projMed));
}

export interface MatchResult {
  motion: UserMotion;
  /** All confirmed candidates ranked best-first */
  candidates: VehicleCandidate[];
  /** Best confirmed candidate overall, if any */
  best: VehicleCandidate | null;
  /** The candidate matching `currentRidingJourneyId`, if tracked */
  current: VehicleCandidate | null;
}

/**
 * Updates the multi-candidate vehicle tracker with the latest active vehicles
 * and user track, returning ranked confirmed candidates.
 */
export function updateVehicleTracker(
  tracker: VehicleTracker,
  vehicles: ActiveVehicle[],
  userTrack: TrackPoint[],
  now: number,
  options: {
    plannedJourneyId?: string | null;
    currentRidingJourneyId?: string | null;
    fallbackDate: string;
    /** Require observations spanning at least this long to be confirmed */
    confirmSpanMs?: number;
    /** Minimum number of correlated observations to confirm */
    minObservations?: number;
  },
): MatchResult {
  const motion = analyzeMotion(userTrack, now);
  const cutoff = now - OBS_WINDOW_MS;

  // Prune stale observations
  for (const [id, list] of tracker.observations) {
    const kept = list.filter((obs) => obs.at >= cutoff);
    if (kept.length === 0) tracker.observations.delete(id);
    else tracker.observations.set(id, kept);
  }
  for (const [id, pos] of tracker.lastPositions) {
    if (now - pos.at > 2 * 60_000) tracker.lastPositions.delete(id);
  }

  const latestUser = userTrack.at(-1);
  if (isFreshAccurateLocation(latestUser, now)) {
    for (const vehicle of vehicles) {
      const ageMs = now - vehicle.updatedAt.getTime();
      if (ageMs > MATCH_VEHICLE_MAX_AGE_MS || ageMs < -15_000) continue;

      // Determine vehicle heading (prefer SIRI bearing, fallback to displacement)
      const prev = tracker.lastPositions.get(vehicle.journeyId);
      let vehicleHeading = vehicle.bearing ?? null;
      if (vehicleHeading === null && prev) {
        if (metresBetween(prev, vehicle) >= 15) {
          vehicleHeading = bearingBetween(prev, vehicle);
        } else {
          vehicleHeading = prev.heading;
        }
      }
      tracker.lastPositions.set(vehicle.journeyId, {
        latitude: vehicle.latitude,
        longitude: vehicle.longitude,
        at: now,
        heading: vehicleHeading,
      });

      const distance = effectiveVehicleDistance(
        latestUser,
        vehicle,
        vehicleHeading,
        ageMs,
      );
      const maxDist = 220 + Math.min(160, Math.max(0, ageMs / 1000) * 5);
      if (distance > maxDist) continue;

      let headingDiff: number | null = null;
      if (motion.heading !== null && vehicleHeading !== null) {
        headingDiff = angleDiffDeg(motion.heading, vehicleHeading);
        // Hard reject buses traveling in the opposite direction when we know user heading
        if (headingDiff > 100) continue;
      }

      const existing = tracker.observations.get(vehicle.journeyId) ?? [];
      existing.push({ at: now, distance, headingDiff, vehicle });
      tracker.observations.set(vehicle.journeyId, existing.slice(-12));
    }
  }

  const minSpan = options.confirmSpanMs ?? CONFIRM_SPAN_MS;
  const minObs = options.minObservations ?? 2;
  const candidates: VehicleCandidate[] = [];
  let current: VehicleCandidate | null = null;

  for (const [journeyId, list] of tracker.observations) {
    if (list.length === 0) continue;
    const latest = list[list.length - 1];
    if (now - latest.at > OBS_FRESH_MS) continue;
    const spanMs = latest.at - list[0].at;
    const medianDistance = median(list.map((obs) => obs.distance));
    const diffs = list
      .map((obs) => obs.headingDiff)
      .filter((d): d is number => d !== null);
    const avgHeadingDiff = diffs.length > 0 ? median(diffs) : null;
    const isContinuity =
      journeyId === options.currentRidingJourneyId ||
      journeyId === options.plannedJourneyId;

    // Lower score = stronger match
    const score =
      medianDistance +
      (avgHeadingDiff ?? 40) * 1.5 -
      Math.min(list.length, 6) * 12 -
      (isContinuity ? 60 : 0);

    const candidate: VehicleCandidate = {
      journeyId,
      date: latest.vehicle.date ?? options.fallbackDate,
      vehicle: latest.vehicle,
      observations: list.length,
      spanMs,
      medianDistance,
      latestDistance: latest.distance,
      avgHeadingDiff,
      score,
    };

    if (journeyId === options.currentRidingJourneyId) {
      current = candidate;
    }

    if (list.length >= minObs && spanMs >= minSpan) {
      candidates.push(candidate);
    }
  }

  candidates.sort((a, b) => a.score - b.score);

  return {
    motion,
    candidates,
    best: candidates[0] ?? null,
    current,
  };
}

/**
 * Decides whether a candidate should override the bus we currently think the
 * user is riding. Requires clear evidence so convoy buses don't cause jitter.
 */
export function shouldSwitchRidingBus(
  result: MatchResult,
  currentRidingJourneyId: string,
): VehicleCandidate | null {
  const other = result.candidates.find(
    (c) => c.journeyId !== currentRidingJourneyId,
  );
  if (!other) return null;
  if (other.observations < 3 || other.spanMs < OVERRIDE_CONFIRM_SPAN_MS) {
    return null;
  }
  const current = result.current;
  // Current bus isn't even near us anymore -> switch cleanly
  if (!current) return other;
  // Current bus is still nearby: only switch if the other bus is decisively closer
  if (
    other.medianDistance + 90 < current.medianDistance &&
    other.latestDistance + 80 < current.latestDistance
  ) {
    return other;
  }
  return null;
}

/**
 * Ranks active vehicles near `location` for the manual "I'm on a different bus"
 * picker, preferring closer buses moving in a compatible direction.
 */
export function listNearbyVehicles(
  vehicles: ActiveVehicle[],
  location: Coordinates,
  now: number,
  options: {
    excludeJourneyId?: string | null;
    userHeading?: number | null;
    maxDistanceM?: number;
    limit?: number;
  } = {},
): { vehicle: ActiveVehicle; distance: number }[] {
  const maxDist = options.maxDistanceM ?? 600;
  const limit = options.limit ?? 8;
  const ranked: { vehicle: ActiveVehicle; distance: number; sortScore: number }[] = [];

  for (const vehicle of vehicles) {
    if (vehicle.journeyId === options.excludeJourneyId) continue;
    const ageMs = now - vehicle.updatedAt.getTime();
    if (ageMs > 60_000 || ageMs < -15_000) continue;
    const distance = effectiveVehicleDistance(
      location,
      vehicle,
      vehicle.bearing ?? null,
      ageMs,
    );
    if (distance > maxDist) continue;
    const headingPenalty =
      options.userHeading != null && vehicle.bearing != null
        ? angleDiffDeg(options.userHeading, vehicle.bearing) * 1.5
        : 0;
    ranked.push({ vehicle, distance, sortScore: distance + headingPenalty });
  }

  return ranked
    .sort((a, b) => a.sortScore - b.sortScore)
    .slice(0, limit)
    .map(({ vehicle, distance }) => ({ vehicle, distance }));
}
