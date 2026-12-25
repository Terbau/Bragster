import { z } from "zod";

// The trip followed in the phone app, on its way to the watch. The phone works
// out what to do now and writes the texts, the same ones as on its Lock Screen,
// see mobile/src/lib/journey.ts. The watch only shows them and counts down.

const TextSchema = z.string().max(300);
/** In seconds since 1970 */
const TimeSchema = z.number().positive().finite();
const HexSchema = z.string().regex(/^#[0-9a-f]{6}$/i);

export const WatchTripStateSchema = z.object({
  step: z.enum([
    "walk",
    "wait",
    "ride",
    "rental",
    "stay",
    "scheduled",
    "arrived",
    "planning",
  ]),
  /** Like "Walk to Prinsens gate P1" */
  headline: TextSchema,
  /** Like "350 m to go" */
  detail: TextSchema.nullable(),
  /** The bus to take, like "3", and its colours */
  line: z.string().max(20).nullable(),
  lineColors: z
    .object({ background: HexSchema, foreground: HexSchema })
    .nullable(),
  countdownTo: TimeSchema.nullable(),
  /** Like "Bus in" */
  countdownLabel: TextSchema.nullable(),
  secondaryCountdownTo: TimeSchema.nullable(),
  /** Like "Line 3 leaves in" */
  secondaryCountdownLabel: TextSchema.nullable(),
  destination: TextSchema,
  arrival: TimeSchema.nullable(),
  inSight: z.boolean(),
  noLiveTracking: z.boolean(),
  mayHaveLeft: z.boolean(),
  progressStart: TimeSchema.nullable(),
  progressEnd: TimeSchema.nullable(),
  /** Like "6 min faster route found" */
  notice: TextSchema.nullable(),
  /** Whether the notice is something you have to act on */
  urgent: z.boolean(),
});

export type WatchTripState = z.infer<typeof WatchTripStateSchema>;

/** Times are whole seconds since 1970, as the watch's numbers are 32 bits */
export interface WatchTrip {
  step: WatchTripState["step"];
  headline: string;
  detail: string | null;
  line: string | null;
  /** The line's colours, like 0xe60000 */
  bg: number | null;
  fg: number | null;
  countdownTo: number | null;
  countdownLabel: string | null;
  secondaryTo: number | null;
  secondaryLabel: string | null;
  destination: string;
  arrival: number | null;
  inSight: boolean;
  noLive: boolean;
  mayHaveLeft: boolean;
  progressStart: number | null;
  progressEnd: number | null;
  notice: string | null;
  urgent: boolean;
  /** When the phone last sent it */
  at: number;
}

/** The phone sends it every minute at least, so by now it has stopped */
const GONE_MS = 60 * 60 * 1000;
/** How long "You're at Lohove" is shown */
const ARRIVED_MS = 10 * 60 * 1000;

const toSeconds = (seconds: number | null) =>
  seconds === null ? null : Math.round(seconds);

const toColor = (hex: string | undefined) =>
  hex === undefined ? null : Number.parseInt(hex.slice(1), 16);

/** What the watch shows. Null when the trip is over, or can't be read. */
export const toWatchTrip = (
  stored: unknown,
  updatedAt: Date,
  now = Date.now(),
): WatchTrip | null => {
  const parsed = WatchTripStateSchema.safeParse(stored);
  if (!parsed.success) return null;
  const state = parsed.data;
  const age = now - updatedAt.getTime();
  if (age > (state.step === "arrived" ? ARRIVED_MS : GONE_MS)) return null;
  return {
    step: state.step,
    headline: state.headline,
    detail: state.detail,
    line: state.line,
    bg: toColor(state.lineColors?.background),
    fg: toColor(state.lineColors?.foreground),
    countdownTo: toSeconds(state.countdownTo),
    countdownLabel: state.countdownLabel,
    secondaryTo: toSeconds(state.secondaryCountdownTo),
    secondaryLabel: state.secondaryCountdownLabel,
    destination: state.destination,
    arrival: toSeconds(state.arrival),
    inSight: state.inSight,
    noLive: state.noLiveTracking,
    mayHaveLeft: state.mayHaveLeft,
    progressStart: toSeconds(state.progressStart),
    progressEnd: toSeconds(state.progressEnd),
    notice: state.notice,
    urgent: state.urgent,
    at: Math.floor(updatedAt.getTime() / 1000),
  };
};
