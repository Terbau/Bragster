import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type WatchTripState, toWatchTrip } from "../watchTrip";

const NOW = Date.UTC(2026, 11, 25, 12, 0, 0);
const seconds = NOW / 1000;

const state = (overrides: Partial<WatchTripState> = {}): WatchTripState => ({
  step: "wait",
  headline: "Hallset from Gløshaugen",
  detail: "2 stops away",
  line: "3",
  lineColors: { background: "#a9d22d", foreground: "#000000" },
  countdownTo: seconds + 125.6,
  countdownLabel: "Bus in",
  secondaryCountdownTo: null,
  secondaryCountdownLabel: null,
  destination: "Hallset",
  arrival: seconds + 1500.2,
  inSight: false,
  noLiveTracking: false,
  mayHaveLeft: false,
  progressStart: null,
  progressEnd: null,
  notice: null,
  urgent: false,
  ...overrides,
});

const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000);

describe("toWatchTrip", () => {
  it("gives whole seconds and colours as numbers", () => {
    const trip = toWatchTrip(state(), new Date(NOW - 1500), NOW);
    assert.equal(trip?.countdownTo, seconds + 126);
    assert.equal(trip?.arrival, seconds + 1500);
    assert.equal(trip?.at, seconds - 2);
    assert.equal(trip?.bg, 0xa9d22d);
    assert.equal(trip?.fg, 0);
    const walk = toWatchTrip(
      state({ line: null, lineColors: null }),
      new Date(NOW),
      NOW,
    );
    assert.equal(walk?.bg, null);
  });

  it("forgets a trip the phone stopped sending", () => {
    assert.ok(toWatchTrip(state(), minutesAgo(59), NOW));
    assert.equal(toWatchTrip(state(), minutesAgo(61), NOW), null);
  });

  it("only shows for a while that you're there", () => {
    const arrived = state({ step: "arrived" });
    assert.ok(toWatchTrip(arrived, minutesAgo(9), NOW));
    assert.equal(toWatchTrip(arrived, minutesAgo(11), NOW), null);
  });

  it("ignores what it can't read", () => {
    assert.equal(toWatchTrip({ step: "fly" }, new Date(NOW), NOW), null);
    assert.equal(toWatchTrip(null, new Date(NOW), NOW), null);
  });
});
