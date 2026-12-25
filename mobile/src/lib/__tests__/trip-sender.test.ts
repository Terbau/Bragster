import assert from "node:assert/strict";
import { beforeEach, describe, it, mock } from "node:test";
import { createTripSender, type WatchTripState } from "../trip-sender";

const START = Date.UTC(2026, 11, 25, 13, 0, 0);

const trip = (overrides: Partial<WatchTripState> = {}): WatchTripState => ({
  step: "walk",
  headline: "Walk to Gløshaugen",
  detail: "350 m to go",
  line: null,
  lineColors: null,
  countdownTo: START / 1000 + 240,
  countdownLabel: "At the stop in",
  secondaryCountdownTo: START / 1000 + 400,
  secondaryCountdownLabel: "Line 3 leaves in",
  destination: "Hallset",
  arrival: START / 1000 + 1500,
  inSight: false,
  noLiveTracking: false,
  mayHaveLeft: false,
  progressStart: null,
  progressEnd: null,
  notice: null,
  urgent: false,
  ...overrides,
});

describe("createTripSender", () => {
  let sent: (WatchTripState | null)[];
  let isOffline: boolean;
  let sender: ReturnType<typeof createTripSender>;

  beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date", "setTimeout"], now: START });
    sent = [];
    isOffline = false;
    sender = createTripSender(async (state) => {
      if (isOffline) throw new Error("Offline");
      sent.push(state);
    });
    sender.setLinked(true);
  });

  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };

  it("sends nothing without a watch", async () => {
    sender.setLinked(false);
    await sender.update(trip());
    await sender.end(null);
    assert.equal(sent.length, 0);
  });

  it("sends news right away, and small changes less often", async () => {
    await sender.update(trip());
    mock.timers.tick(4000);
    await sender.update(trip({ detail: "340 m to go" }));
    assert.equal(sent.length, 1);
    await sender.update(trip({ step: "wait", headline: "Hallset" }));
    assert.equal(sent.length, 2);
    // The bus is a bit later, which the countdown is wrong about by then
    await sender.update(
      trip({
        step: "wait",
        headline: "Hallset",
        countdownTo: START / 1000 + 265,
      }),
    );
    assert.equal(sent.length, 3);
    mock.timers.tick(10_000);
    await sender.update(
      trip({ step: "wait", headline: "Hallset", detail: "1 stop away" }),
    );
    assert.equal(sent.length, 4);
  });

  it("says it's up to date when nothing changes", async () => {
    await sender.update(trip());
    mock.timers.tick(59_000);
    await sender.update(trip());
    assert.equal(sent.length, 1);
    mock.timers.tick(1000);
    await sender.update(trip());
    assert.equal(sent.length, 2);
  });

  it("tries again after a while without internet", async () => {
    isOffline = true;
    await sender.update(trip());
    isOffline = false;
    mock.timers.tick(4000);
    await sender.update(trip());
    assert.equal(sent.length, 0);
    mock.timers.tick(4000);
    await sender.update(trip());
    assert.equal(sent.length, 1);
  });

  it("keeps trying to end the trip, unless another is started", async () => {
    await sender.update(trip());
    isOffline = true;
    void sender.end(null);
    await settle();
    isOffline = false;
    mock.timers.tick(8000);
    await settle();
    assert.deepEqual(sent.slice(1), [null]);

    isOffline = true;
    void sender.end(null);
    await settle();
    isOffline = false;
    await sender.update(trip({ destination: "Lade" }));
    mock.timers.tick(8000);
    await settle();
    await sender.update(trip({ destination: "Lade" }));
    assert.equal(sent.includes(null), true);
    assert.equal(sent[sent.length - 1]?.destination, "Lade");
    assert.equal(sent.filter((state) => state === null).length, 1);
  });

  it("waits for a request on its way before ending the trip", async () => {
    const answers: (() => void)[] = [];
    const slow = createTripSender(
      (state) =>
        new Promise<void>((resolve) => {
          sent.push(state);
          answers.push(resolve);
        }),
    );
    slow.setLinked(true);
    void slow.update(trip());
    void slow.end(null);
    await settle();
    assert.equal(sent.length, 1);
    answers[0]();
    await settle();
    assert.deepEqual(sent[1], null);
  });
});
