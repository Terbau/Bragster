import type { QuayCall, TripCall } from "./entur";

/**
 * Bus-lane-aware traffic congestion estimation using live bus probes from Entur.
 *
 * Why bus probes instead of generic car traffic (e.g. Google Maps)?
 * Roads with dedicated bus lanes often show heavy car congestion while buses
 * cruise at timetable speed. Conversely, Entur's SIRI-ET propagates a bus's
 * *current* delay as a flat offset to future stops, assuming normal timetable
 * speed ahead even when the road ahead is gridlocked.
 *
 * By comparing actual vs aimed stop-to-stop travel times of buses that JUST
 * traversed (or are currently stuck on) the exact upcoming quays, we measure
 * real bus-only congestion and subtract anything Entur already accounted for.
 */

/** Ignore probe traversals older than this */
const PROBE_MAX_AGE_MS = 25 * 60 * 1000;
/** Extra delay below this per link is normal signal/boarding noise */
const MIN_LINK_EXTRA_MS = 45 * 1000;
/** Minimum total unaccounted extra delay before flagging congestion */
export const MIN_CONGESTION_MS = 90 * 1000;
/** Threshold for "heavy" congestion */
const HEAVY_CONGESTION_MS = 4 * 60 * 1000;
/** Cap single-link congestion so one broken/abandoned trip can't explode ETAs */
const MAX_LINK_EXTRA_MS = 20 * 60 * 1000;

export interface CongestedSegment {
  fromPosition: number;
  toPosition: number;
  fromName: string;
  toName: string;
  /** Unaccounted extra ms beyond what Entur already expects for our bus */
  extraMs: number;
  probes: number;
  source: "probes" | "in_progress" | "own_bus";
}

export interface CorridorCongestion {
  /** Total unaccounted extra travel time across the upcoming stops (ms) */
  totalExtraMs: number;
  /** Cumulative unaccounted extra ms from `fromPosition` to each upcoming stop position */
  extraByPosition: Record<number, number>;
  severity: "none" | "moderate" | "heavy";
  probeCount: number;
  segments: CongestedSegment[];
  slowestSegment: CongestedSegment | null;
}

const aimedDepMs = (call: TripCall) =>
  (call.aimedDeparture ?? call.aimedArrival).getTime();

const probeDepMs = (call: QuayCall): number | null => {
  if (call.actualDeparture) return call.actualDeparture.getTime();
  // Non-timing-point stop where arrival == departure: actualArrival is close enough
  if (
    call.actualArrival &&
    Math.abs(call.aimedDeparture.getTime() - call.aimedArrival.getTime()) <=
      30_000
  ) {
    return call.actualArrival.getTime();
  }
  return null;
};

function weightedMedian(samples: { value: number; weight: number }[]): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a.value - b.value);
  const totalWeight = sorted.reduce((sum, s) => sum + s.weight, 0);
  let acc = 0;
  for (const sample of sorted) {
    acc += sample.weight;
    if (acc >= totalWeight / 2) return sample.value;
  }
  return sorted[sorted.length - 1].value;
}

/**
 * Measures extra delay gained by our own bus over its recent passed stops,
 * as a fallback when no ahead bus probes exist on a low-frequency corridor.
 */
function measureOwnBusSlowdownRatio(
  allCalls: TripCall[],
  startPosition: number,
  now: number,
): number {
  const passed = allCalls
    .filter(
      (call) =>
        call.position <= startPosition &&
        !call.cancelled &&
        (call.actualArrival !== null || call.actualDeparture !== null),
    )
    .sort((a, b) => a.position - b.position);

  let extraMs = 0;
  let aimedMs = 0;

  // Check up to the last 3 completed links of our own bus
  const tail = passed.slice(-4);
  for (let i = 1; i < tail.length; i++) {
    const prev = tail[i - 1];
    const curr = tail[i];
    const dep = prev.actualDeparture ?? prev.actualArrival;
    const arr = curr.actualArrival ?? curr.actualDeparture;
    if (!dep || !arr) continue;
    if (now - arr.getTime() > 15 * 60_000) continue;
    const linkAimed = Math.max(30_000, curr.aimedArrival.getTime() - aimedDepMs(prev));
    const linkActual = arr.getTime() - dep.getTime();
    if (linkActual > linkAimed) {
      extraMs += Math.min(MAX_LINK_EXTRA_MS, linkActual - linkAimed);
      aimedMs += linkAimed;
    } else {
      aimedMs += linkAimed;
    }
  }

  // Also check if our bus is currently stuck mid-link after the last passed stop
  const lastPassed = passed.at(-1);
  const nextCall = allCalls.find(
    (call) => call.position > (lastPassed?.position ?? -1) && !call.cancelled,
  );
  if (lastPassed?.actualDeparture && nextCall && !nextCall.actualArrival) {
    const elapsed = now - lastPassed.actualDeparture.getTime();
    const linkAimed = Math.max(
      30_000,
      nextCall.aimedArrival.getTime() - aimedDepMs(lastPassed),
    );
    if (elapsed > linkAimed + 90_000 && elapsed < 25 * 60_000) {
      extraMs += Math.min(MAX_LINK_EXTRA_MS, elapsed - linkAimed);
      aimedMs += linkAimed;
    }
  }

  // Only report an own-bus slowdown if it lost at least 2 minutes and >= 60% over aimed
  if (extraMs < 2 * 60_000 || aimedMs <= 0) return 0;
  const ratio = extraMs / aimedMs;
  if (ratio < 0.6) return 0;
  // Conservative cap (max 1.5x extra time) so we don't over-extrapolate
  return Math.min(1.5, ratio * 0.6);
}

/**
 * Estimates bus-only congestion along the upcoming segment of a ride
 * (`fromPosition` to `toPosition` inclusive) using recent bus calls at those
 * exact quays plus optional own-bus slowdown fallback.
 */
export function estimateCorridorCongestion(input: {
  /** All calls of our bus trip */
  calls: TripCall[];
  /** Start of the upcoming segment (e.g. next stop if riding, or boarding stop if waiting) */
  fromPosition: number;
  /** End of the planned ride (e.g. leg.toPosition) */
  toPosition: number;
  /** Our own journeyId (excluded from ahead-probes, handled via own-bus signal) */
  ownJourneyId?: string | null;
  /** Recent calls at the upcoming quays from `fetchQuayCalls` */
  quayCalls: Map<string, QuayCall[]>;
  /** Currently active journeyIds (helps confirm in-progress stalled probes) */
  activeJourneyIds?: Set<string>;
  now: number;
}): CorridorCongestion {
  const {
    calls,
    fromPosition,
    toPosition,
    ownJourneyId = null,
    quayCalls,
    activeJourneyIds,
    now,
  } = input;

  const upcoming = calls
    .filter(
      (call) =>
        call.position >= fromPosition &&
        call.position <= toPosition &&
        !call.cancelled,
    )
    .sort((a, b) => a.position - b.position);

  const empty: CorridorCongestion = {
    totalExtraMs: 0,
    extraByPosition: { [fromPosition]: 0 },
    severity: "none",
    probeCount: 0,
    segments: [],
    slowestSegment: null,
  };

  if (upcoming.length < 2) return empty;

  // Index quay calls by quayId -> journeyId -> QuayCall[] (handles loops)
  const callsByQuayAndJourney = new Map<string, Map<string, QuayCall[]>>();
  for (const [quayId, list] of quayCalls) {
    const byJourney = new Map<string, QuayCall[]>();
    for (const call of list) {
      if (call.cancelled || call.journeyId === ownJourneyId) continue;
      const arr = byJourney.get(call.journeyId);
      if (arr) arr.push(call);
      else byJourney.set(call.journeyId, [call]);
    }
    callsByQuayAndJourney.set(quayId, byJourney);
  }

  const ownSlowdownRatio = measureOwnBusSlowdownRatio(calls, fromPosition, now);
  const segments: CongestedSegment[] = [];
  const extraByPosition: Record<number, number> = { [upcoming[0].position]: 0 };
  let cumulativeExtra = 0;
  const uniqueProbes = new Set<string>();

  for (let i = 0; i < upcoming.length - 1; i++) {
    const a = upcoming[i];
    const b = upcoming[i + 1];
    const ourAimedMs = Math.max(30_000, b.aimedArrival.getTime() - aimedDepMs(a));
    const ourExpectedMs = Math.max(
      30_000,
      b.expectedArrival.getTime() - a.expectedDeparture.getTime(),
    );
    const enturAlreadyAddedMs = Math.max(0, ourExpectedMs - ourAimedMs);

    const aJourneys = callsByQuayAndJourney.get(a.quayId);
    const bJourneys = callsByQuayAndJourney.get(b.quayId);

    const completedSamples: { value: number; weight: number; id: string }[] = [];
    const inProgressSamples: { value: number; weight: number; id: string }[] = [];

    if (aJourneys && bJourneys) {
      for (const [journeyId, aList] of aJourneys) {
        const bList = bJourneys.get(journeyId);
        if (!bList) continue;
        // Find matching consecutive call pair on the probe journey
        for (const callA of aList) {
          const depA = probeDepMs(callA);
          if (depA === null) continue;
          const ageA = now - depA;
          if (ageA < 0 || ageA > PROBE_MAX_AGE_MS) continue;

          // Match the earliest call at B aimed after callA within comparable corridor duration
          const callB = bList.find((candidate) => {
            const probeAimed =
              candidate.aimedArrival.getTime() - callA.aimedDeparture.getTime();
            if (probeAimed <= 0) return false;
            const tolerance = Math.max(90_000, ourAimedMs * 0.6);
            return Math.abs(probeAimed - ourAimedMs) <= tolerance;
          });
          if (!callB) continue;

          const probeAimedMs = Math.max(
            30_000,
            callB.aimedArrival.getTime() - callA.aimedDeparture.getTime(),
          );
          // Recency weight: buses from the last 5 min count ~2x buses from 20 min ago
          const recencyWeight = Math.max(0.25, 1 - ageA / (PROBE_MAX_AGE_MS * 1.2));

          if (callB.actualArrival) {
            const actualMs = callB.actualArrival.getTime() - depA;
            if (actualMs < 0 || actualMs > MAX_LINK_EXTRA_MS + probeAimedMs) {
              continue;
            }
            const extra = Math.max(
              -60_000,
              Math.min(MAX_LINK_EXTRA_MS, actualMs - probeAimedMs),
            );
            completedSamples.push({
              value: extra,
              weight: recencyWeight,
              id: journeyId,
            });
          } else {
            // In-progress probe: bus departed A and hasn't reached B yet
            const elapsedMs = now - depA;
            const isLikelyStillRunning =
              activeJourneyIds
                ? activeJourneyIds.has(journeyId)
                : callB.expectedArrival.getTime() >= now - 5 * 60_000;
            if (
              isLikelyStillRunning &&
              elapsedMs > probeAimedMs + 75_000 &&
              elapsedMs < MAX_LINK_EXTRA_MS + probeAimedMs
            ) {
              const lowerBoundExtra = Math.min(
                MAX_LINK_EXTRA_MS,
                elapsedMs - probeAimedMs,
              );
              inProgressSamples.push({
                value: lowerBoundExtra,
                weight: recencyWeight * 0.9,
                id: journeyId,
              });
            }
          }
        }
      }
    }

    let measuredExtraMs = 0;
    let source: CongestedSegment["source"] = "probes";
    let probesUsed = 0;

    const allProbeSamples = [...completedSamples, ...inProgressSamples];
    if (allProbeSamples.length >= 2) {
      measuredExtraMs = weightedMedian(allProbeSamples);
      probesUsed = new Set(allProbeSamples.map((s) => s.id)).size;
      source =
        completedSamples.length === 0 && inProgressSamples.length > 0
          ? "in_progress"
          : "probes";
      for (const s of allProbeSamples) uniqueProbes.add(s.id);
    } else if (allProbeSamples.length === 1) {
      // Single probe: dampen slightly to guard against one-off boarding delays
      const single = allProbeSamples[0];
      measuredExtraMs = single.value >= 90_000 ? single.value * 0.75 : 0;
      probesUsed = 1;
      source = inProgressSamples.length === 1 ? "in_progress" : "probes";
      uniqueProbes.add(single.id);
    } else if (ownSlowdownRatio > 0 && i < 3) {
      // No ahead probes on this link: conservatively extrapolate own bus slowdown over next 1-3 stops
      measuredExtraMs = Math.min(
        5 * 60_000,
        ourAimedMs * ownSlowdownRatio * (1 - i * 0.25),
      );
      source = "own_bus";
    }

    const unaccountedMs = Math.max(0, measuredExtraMs - enturAlreadyAddedMs);
    if (unaccountedMs >= MIN_LINK_EXTRA_MS) {
      const rounded = Math.round(unaccountedMs);
      cumulativeExtra += rounded;
      segments.push({
        fromPosition: a.position,
        toPosition: b.position,
        fromName: a.name,
        toName: b.name,
        extraMs: rounded,
        probes: probesUsed,
        source,
      });
    }
    extraByPosition[b.position] = cumulativeExtra;
  }

  if (cumulativeExtra < MIN_CONGESTION_MS) {
    return {
      ...empty,
      probeCount: uniqueProbes.size,
    };
  }

  const slowestSegment =
    segments.reduce<CongestedSegment | null>(
      (best, seg) => (!best || seg.extraMs > best.extraMs ? seg : best),
      null,
    ) ?? null;

  return {
    totalExtraMs: cumulativeExtra,
    extraByPosition,
    severity: cumulativeExtra >= HEAVY_CONGESTION_MS ? "heavy" : "moderate",
    probeCount: uniqueProbes.size,
    segments,
    slowestSegment,
  };
}

/** Human-readable congestion note for StepCard / Live Activity */
export function formatCongestionNote(
  congestion: CorridorCongestion | null | undefined,
): string | null {
  if (!congestion || congestion.totalExtraMs < MIN_CONGESTION_MS) return null;
  const minutes = Math.max(2, Math.round(congestion.totalExtraMs / 60_000));
  return congestion.severity === "heavy"
    ? `Heavy bus traffic ahead (+${minutes} min)`
    : `Slow bus traffic ahead (+${minutes} min)`;
}

/**
 * Shifts the arrival time of a pattern whose transit leg traverses the
 * measured congested corridor (`journeyId` up to `leg.toPosition`), along
 * with downstream walking/rental legs, so routing & suggestions account for
 * bus-only traffic congestion ahead.
 */
export function applyCongestionToPattern<
  T extends {
    start: number;
    end: number;
    legs: {
      journeyId: string | null;
      toPosition: number | null;
      start: number;
      end: number;
    }[];
  },
>(
  pattern: T,
  journeyId: string,
  congestion: CorridorCongestion | null | undefined,
): T {
  if (!congestion || congestion.totalExtraMs < MIN_CONGESTION_MS) {
    return pattern;
  }
  const index = pattern.legs.findIndex((leg) => leg.journeyId === journeyId);
  if (index < 0) return pattern;
  const targetLeg = pattern.legs[index];
  if (targetLeg.toPosition === null) return pattern;
  const extra = congestion.extraByPosition[targetLeg.toPosition] ?? 0;
  if (extra < MIN_CONGESTION_MS) return pattern;

  let shift = 0;
  const legs = pattern.legs.map((leg, i) => {
    if (i < index) return leg;
    if (i === index) {
      shift = extra;
      return { ...leg, end: leg.end + shift };
    }
    if (leg.journeyId === null) {
      // Downstream walk/rental shifts by the same delay
      return { ...leg, start: leg.start + shift, end: leg.end + shift };
    }
    // Downstream transit leg leaves at its own timetable; if we'd miss it,
    // our adjusted arrival is at least as late as when we'd reach the stop.
    const prevEnd = pattern.legs[i - 1].end + shift;
    if (prevEnd > leg.start + 30_000) {
      // Missed connection: push arrival conservatively by the overflow
      const overflow = prevEnd - leg.start;
      shift = overflow;
      return { ...leg, start: leg.start + overflow, end: leg.end + overflow };
    }
    shift = 0;
    return leg;
  });

  const end = Math.max(pattern.end, legs.at(-1)?.end ?? pattern.end);
  return { ...pattern, legs, end };
}
