import type { JourneyLiveActivityState } from "../../modules/bus-live-activity";
import type { TransportColors } from "./transport-colors";

/**
 * What a linked Garmin watch shows of a trip: the same as the Live Activity,
 * without its buttons
 */
export type WatchTripState = Omit<
  JourneyLiveActivityState,
  "canSwitch" | "canFinishStopover" | "canStartTrip" | "vehicleMode"
> & { lineColors: TransportColors | null };

/** How often small changes are sent, like how far there's left to walk */
const DETAIL_MS = 10 * 1000;
/** Sent this often also without changes, so the watch knows it's up to date */
const UNCHANGED_MS = 60 * 1000;
/** After a request that failed */
const RETRY_MS = 8 * 1000;
/** Countdowns run by themselves, so only this much of a change is sent now */
const MOVED_S = 20;
/** The end of a trip isn't followed by more updates, so it's tried again */
const END_TRIES = 4;

const hasMoved = (a: number | null, b: number | null) =>
  a === null || b === null ? a !== b : Math.abs(a - b) >= MOVED_S;

/** Whether something you'd act on is different, like which bus to take */
const isNews = (a: WatchTripState, b: WatchTripState) =>
  a.step !== b.step ||
  a.headline !== b.headline ||
  a.line !== b.line ||
  a.notice !== b.notice ||
  a.urgent !== b.urgent ||
  a.inSight !== b.inSight ||
  a.noLiveTracking !== b.noLiveTracking ||
  a.mayHaveLeft !== b.mayHaveLeft ||
  hasMoved(a.countdownTo, b.countdownTo) ||
  hasMoved(a.secondaryCountdownTo, b.secondaryCountdownTo);

/**
 * Sends a trip that's checked every few seconds, but only as often as it's
 * worth it, and one request at a time. `send` gets null when it's over.
 */
export function createTripSender(
  send: (state: WatchTripState | null) => Promise<unknown>,
) {
  let isLinked = false;
  let sent: { state: WatchTripState; at: number } | null = null;
  let failedAt = Number.NEGATIVE_INFINITY;
  let request: Promise<boolean> | null = null;
  /** Goes up with each trip and each end, so an old one isn't sent over it */
  let version = 0;
  let isEnded = false;

  const run = (state: WatchTripState | null) => {
    const current = send(state)
      .then(() => true)
      .catch(() => false)
      .finally(() => {
        if (request === current) request = null;
      });
    request = current;
    return current;
  };

  const isDue = (state: WatchTripState, now: number) => {
    if (now - failedAt < RETRY_MS) return false;
    if (!sent) return true;
    if (isNews(sent.state, state)) return true;
    const age = now - sent.at;
    if (age >= UNCHANGED_MS) return true;
    return (
      age >= DETAIL_MS && JSON.stringify(sent.state) !== JSON.stringify(state)
    );
  };

  return {
    /** Nothing is sent without a linked watch */
    setLinked(linked: boolean) {
      isLinked = linked;
      if (!linked) sent = null;
    },
    /** Called at every check. What isn't sent now is sent with a later one. */
    async update(state: WatchTripState) {
      if (isEnded) {
        isEnded = false;
        version++;
        sent = null;
      }
      const now = Date.now();
      if (!isLinked || request || !isDue(state, now)) return;
      const isSent = await run(state);
      if (isSent) sent = { state, at: now };
      else failedAt = Date.now();
    },
    /** The trip is over. With a state, that's what's left on the watch. */
    async end(state: WatchTripState | null) {
      isEnded = true;
      const mine = ++version;
      if (!isLinked) return;
      for (let tries = 0; tries < END_TRIES; tries++) {
        // A request from before could otherwise get there last
        while (request) await request;
        if (version !== mine) return;
        if (await run(state)) return;
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    },
  };
}
