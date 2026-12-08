import type { Place } from "./places";
import type { TripPattern } from "./trip-planner";

/** A place on the way, with the stay there before going on */
export interface ChainAnchor {
  place: Place;
  /** How long is stayed there before going on. Zero at the destination. */
  minutes: number;
  /** The stop on the way it is, null at the destination */
  stopoverId: string | null;
}

/** One part of a chain, from a place on the way to the next */
export interface ChainPart {
  from: Place;
  to: Place;
  /** How long is stayed at `from` before it */
  minutes: number;
  /** The stop on the way `from` is */
  stopoverId: string | null;
  /** Null when no route was found */
  pattern: TripPattern | null;
}

export interface ArrivalChain {
  /** The parts in the order they're gone */
  later: ChainPart[];
  /** When the last part gets there, null when it couldn't be found */
  arrival: number | null;
  /**
   * When you must be at the first anchor to make the whole chain. Null when
   * a part couldn't be planned.
   */
  requiredAt: number | null;
}

/**
 * Plans the parts after the next place from the destination backwards, so
 * the last one gets there by `arriveBy`. Each part is planned to arrive by
 * the time the part after it has to leave, less the stay before it. The
 * first part, from where you are, is planned in journey.ts to arrive by
 * `requiredAt`.
 */
export async function planChainByArrival(
  anchors: ChainAnchor[],
  arriveBy: number,
  findArrivingBy: (
    from: Place,
    to: Place,
    when: number,
  ) => Promise<TripPattern | null>,
): Promise<ArrivalChain> {
  const later: ChainPart[] = [];
  let deadline = arriveBy;
  let arrival: number | null = null;
  for (let index = anchors.length - 1; index >= 1; index--) {
    const from = anchors[index - 1];
    const to = anchors[index];
    const pattern = await findArrivingBy(from.place, to.place, deadline);
    if (!pattern) {
      return { later: later.reverse(), arrival, requiredAt: null };
    }
    later.push({
      from: from.place,
      to: to.place,
      minutes: from.minutes,
      stopoverId: from.stopoverId,
      pattern,
    });
    if (index === anchors.length - 1) arrival = pattern.end;
    deadline = pattern.start - from.minutes * 60_000;
  }
  return {
    later: later.reverse(),
    arrival,
    requiredAt: later.length > 0 ? deadline : null,
  };
}
