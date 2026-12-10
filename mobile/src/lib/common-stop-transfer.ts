import { metresBetween } from "./bus-utils";
import type { TripCall } from "./entur";
import { isTransit, type TripLeg, type TripPattern } from "./trip-planner";

/**
 * Common-stop transfer optimization.
 *
 * Entur optimizes every itinerary independently and transfers at the first
 * stop two lines meet — often a big, split-platform intersection (like
 * Prinsens gate / Kongens gate, Studentersamfundet, or Lerkendal) where
 * competing onward lines depart from different sides of the street.
 *
 * When a competing onward bus leaves from a nearby platform within a few
 * minutes and reaches the destination around the same time, staying on the
 * first bus for 1-3 more stops to a shared quay where *both* onward buses
 * stop (like Nidarosdomen for lines 22 and 3) preserves the arrival time,
 * removes an intersection walk, and lets you board whichever bus arrives
 * first if delays shift.
 */

/** Max distance between platforms at the same intersection / hub */
const HUB_RADIUS_M = 280;
/** Competing onward bus departure window relative to the planned onward bus */
const COMPETING_BEFORE_MS = 2 * 60 * 1000;
const COMPETING_AFTER_MS = 7 * 60 * 1000;
/** Competing onward route must arrive within this much of the planned route */
const COMPETING_ARRIVAL_SLACK_MS = 6 * 60 * 1000;
/** How many stops further along legA we look for a shared quay */
const MAX_DOWNSTREAM_STOPS = 4;
/** Minimum connection buffer at the exact same quay (0 m walk) */
const MIN_SAME_QUAY_MARGIN_MS = 30 * 1000;
/** Minimum margin when moving downstream purely to avoid a split-platform walk */
const MIN_WALK_SAVING_MARGIN_MS = 60 * 1000;
/** Minimum walk between platforms to count as a split-platform transfer */
const SPLIT_WALK_M = 25;
/** Max wait at common stop for a backup line to still be relevant */
const MAX_BACKUP_WAIT_MS = 15 * 60 * 1000;

export interface CompetingOnward {
  leg: TripLeg;
  patternEnd: number;
}

/** Finds transfer pairs `(legAIndex, legBIndex)` with only optional walks between them */
export function findTransferPairs(
  pattern: TripPattern,
): { firstIndex: number; secondIndex: number; walkMetres: number }[] {
  const pairs: {
    firstIndex: number;
    secondIndex: number;
    walkMetres: number;
  }[] = [];
  for (let i = 0; i < pattern.legs.length; i++) {
    if (!isTransit(pattern.legs[i])) continue;
    let walkMetres = 0;
    for (let j = i + 1; j < pattern.legs.length; j++) {
      const next = pattern.legs[j];
      if (isTransit(next)) {
        pairs.push({ firstIndex: i, secondIndex: j, walkMetres });
        break;
      }
      if (next.rented) break;
      walkMetres += next.distance;
    }
  }
  return pairs;
}

/**
 * Extracts competing onward bus legs near a transfer hub from a pool of
 * candidate patterns (both from the main planTrip results and optional
 * hub-level onwards query).
 */
export function findCompetingOnwardBuses(
  pattern: TripPattern,
  legA: TripLeg,
  legB: TripLeg,
  pool: TripPattern[],
): CompetingOnward[] {
  const seen = new Set<string>();
  const results: CompetingOnward[] = [];

  for (const candidate of pool) {
    if (candidate.end > pattern.end + COMPETING_ARRIVAL_SLACK_MS) continue;
    for (const leg of candidate.legs) {
      if (!isTransit(leg) || !leg.journeyId) continue;
      if (leg.journeyId === legA.journeyId || leg.journeyId === legB.journeyId) {
        continue;
      }
      if (seen.has(leg.journeyId)) continue;
      // Must leave from the same intersection / hub area
      const nearHub =
        metresBetween(leg.from, legA.to) <= HUB_RADIUS_M ||
        metresBetween(leg.from, legB.from) <= HUB_RADIUS_M;
      if (!nearHub) continue;
      // Must depart within the competing timeframe and after legA arrives
      if (leg.start < legA.end) continue;
      const diff = leg.start - legB.start;
      if (diff < -COMPETING_BEFORE_MS || diff > COMPETING_AFTER_MS) continue;

      seen.add(leg.journeyId);
      results.push({ leg, patternEnd: candidate.end });
    }
  }
  return results;
}

const arrivalTimeMs = (call: TripCall) =>
  (call.actualArrival ?? call.expectedArrival).getTime();

const departureTimeMs = (call: TripCall) =>
  (call.actualDeparture ?? call.expectedDeparture).getTime();

const aimedDepTimeMs = (call: TripCall) =>
  (call.aimedDeparture ?? call.aimedArrival).getTime();

interface CommonStopChoice {
  callA: TripCall;
  callB: TripCall;
  gainedBackups: string[];
  allBackups: string[];
  marginB: number;
  stopsDownstream: number;
}

/**
 * Rewrites a transfer `(legA -> legB)` in `pattern` to a better downstream
 * common stop when:
 * 1) Competing onward buses from different platforms at the intersection
 *    converge at the exact same quay downstream (e.g. Line 22 from Prinsens +
 *    Line 3 from Kongens both stopping at Nidarosdomen), OR
 * 2) The original transfer requires walking between split platforms (>= 25m)
 *    and moving 1-2 stops downstream gives a 0m same-quay transfer onto the
 *    same bus with a comfortable margin.
 */
export function optimizeTransferInPattern(input: {
  pattern: TripPattern;
  firstIndex: number;
  secondIndex: number;
  walkMetres: number;
  competing: CompetingOnward[];
  callsByJourney: Map<string, TripCall[]>;
}): TripPattern {
  const {
    pattern,
    firstIndex,
    secondIndex,
    walkMetres,
    competing,
    callsByJourney,
  } = input;
  const legA = pattern.legs[firstIndex];
  const legB = pattern.legs[secondIndex];
  if (
    !legA?.journeyId ||
    !legB?.journeyId ||
    legA.fromPosition === null ||
    legA.toPosition === null ||
    legB.fromPosition === null ||
    legB.toPosition === null
  ) {
    return pattern;
  }

  const callsA = callsByJourney.get(legA.journeyId);
  const callsB = callsByJourney.get(legB.journeyId);
  if (!callsA || !callsB) return pattern;

  const originalWalkMs = pattern.legs
    .slice(firstIndex + 1, secondIndex)
    .reduce((sum, leg) => sum + (leg.end - leg.start), 0);
  const originalEffectiveMargin = legB.start - (legA.end + originalWalkMs);
  const wasSplitPlatform =
    legA.to.quayId !== legB.from.quayId || walkMetres >= SPLIT_WALK_M;

  // Check which competing buses already share legB's original quay
  const originalSameQuayBackups = new Set<string>();
  for (const { leg: legC } of competing) {
    if (legC.from.quayId && legC.from.quayId === legB.from.quayId && legC.line) {
      originalSameQuayBackups.add(legC.line);
    }
  }

  const downstreamA = callsA
    .filter(
      (call) =>
        call.position > legA.toPosition! &&
        call.position <= legA.toPosition! + MAX_DOWNSTREAM_STOPS &&
        !call.cancelled,
    )
    .sort((a, b) => a.position - b.position);

  let bestChoice: CommonStopChoice | null = null;

  for (const callA of downstreamA) {
    const callB = callsB.find(
      (call) =>
        !call.cancelled &&
        call.quayId === callA.quayId &&
        call.position >= legB.fromPosition! &&
        call.position < legB.toPosition!,
    );
    if (!callB) continue;

    const arrA = arrivalTimeMs(callA);
    const depB = departureTimeMs(callB);
    const marginB = depB - arrA;
    if (marginB < MIN_SAME_QUAY_MARGIN_MS) continue;

    const stopsDownstream = callA.position - legA.toPosition!;

    // Check which competing onward buses also stop at this exact same quay
    const gainedSet = new Set<string>();
    const allBackupsSet = new Set<string>();
    for (const { leg: legC } of competing) {
      if (!legC.journeyId || legC.fromPosition === null || legC.toPosition === null) {
        continue;
      }
      const callsC = callsByJourney.get(legC.journeyId);
      if (!callsC) continue;
      const callC = callsC.find(
        (call) =>
          !call.cancelled &&
          call.quayId === callA.quayId &&
          call.position >= legC.fromPosition! &&
          call.position < legC.toPosition!,
      );
      if (!callC) continue;
      const depC = departureTimeMs(callC);
      const marginC = depC - arrA;
      if (marginC < MIN_SAME_QUAY_MARGIN_MS || marginC > MAX_BACKUP_WAIT_MS) {
        continue;
      }
      const label = legC.line ?? "?";
      if (label !== legB.line) {
        allBackupsSet.add(label);
        if (legC.from.quayId !== legB.from.quayId) {
          gainedSet.add(label);
        }
      }
    }

    const gainedBackups = [...gainedSet].sort((a, b) =>
      a.localeCompare(b, "nb", { numeric: true }),
    );
    const allBackups = [...allBackupsSet].sort((a, b) =>
      a.localeCompare(b, "nb", { numeric: true }),
    );

    const qualifiesByConvergence =
      gainedBackups.length > 0 &&
      // Don't make a comfortable transfer dangerously tight unless a backup is comfortable
      (marginB >= 45_000 || originalEffectiveMargin < 90_000);

    const qualifiesByEliminatingWalk =
      wasSplitPlatform &&
      stopsDownstream <= 2 &&
      marginB >= MIN_WALK_SAVING_MARGIN_MS &&
      marginB >= Math.min(2 * 60_000, originalEffectiveMargin) - 60_000;

    if (!qualifiesByConvergence && !qualifiesByEliminatingWalk) continue;

    // Prefer more gained backup lines; on tie, prefer the earliest downstream stop
    if (
      !bestChoice ||
      gainedBackups.length > bestChoice.gainedBackups.length ||
      (gainedBackups.length === bestChoice.gainedBackups.length &&
        allBackups.length > bestChoice.allBackups.length)
    ) {
      bestChoice = {
        callA,
        callB,
        gainedBackups,
        allBackups,
        marginB,
        stopsDownstream,
      };
    }
  }

  if (!bestChoice) {
    // Even if we stay at the original quay, attach any same-quay backup lines if present
    if (originalSameQuayBackups.size > 0 && !legB.backupLines?.length) {
      const backups = [...originalSameQuayBackups]
        .filter((line) => line !== legB.line)
        .sort((a, b) => a.localeCompare(b, "nb", { numeric: true }));
      if (backups.length > 0) {
        const legs = [...pattern.legs];
        legs[secondIndex] = { ...legB, backupLines: backups };
        return { ...pattern, legs };
      }
    }
    return pattern;
  }

  const { callA, callB, allBackups } = bestChoice;
  const arrA = arrivalTimeMs(callA);
  const depB = departureTimeMs(callB);

  const newLegA: TripLeg = {
    ...legA,
    to: {
      name: callA.name,
      latitude: callA.latitude ?? legA.to.latitude,
      longitude: callA.longitude ?? legA.to.longitude,
      quayId: callA.quayId,
      platform: callA.platform ?? null,
    },
    toPosition: callA.position,
    end: arrA,
    aimedEnd: callA.aimedArrival.getTime(),
    // Drop stale geometry so RouteMap draws through the updated stops to callA
    geometry: null,
    stops: callsA
      .filter(
        (call) =>
          call.position > legA.fromPosition! &&
          call.position < callA.position &&
          call.latitude !== null &&
          call.longitude !== null,
      )
      .map((call) => ({
        name: call.name,
        latitude: call.latitude!,
        longitude: call.longitude!,
      })),
  };

  const newLegB: TripLeg = {
    ...legB,
    from: {
      name: callB.name,
      latitude: callB.latitude ?? legB.from.latitude,
      longitude: callB.longitude ?? legB.from.longitude,
      quayId: callB.quayId,
      platform: callB.platform ?? null,
    },
    fromPosition: callB.position,
    start: depB,
    aimedStart: aimedDepTimeMs(callB),
    backupLines: allBackups.length > 0 ? allBackups : legB.backupLines,
    stops: callsB
      .filter(
        (call) =>
          call.position > callB.position &&
          call.position < legB.toPosition! &&
          call.latitude !== null &&
          call.longitude !== null,
      )
      .map((call) => ({
        name: call.name,
        latitude: call.latitude!,
        longitude: call.longitude!,
      })),
  };

  // Replace [legA, ...intermediateWalks, legB] with [newLegA, newLegB] (same quay, 0m walk)
  const legs = [
    ...pattern.legs.slice(0, firstIndex),
    newLegA,
    newLegB,
    ...pattern.legs.slice(secondIndex + 1),
  ];

  return { ...pattern, legs };
}
