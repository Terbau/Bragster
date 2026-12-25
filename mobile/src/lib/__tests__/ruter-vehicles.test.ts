import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { getBusProgress, type TripCall } from "../entur";
import {
  fetchRuterVehicle,
  type RuterProgress,
  toRuterPosition,
} from "../ruter-vehicles";

const NOW = Date.UTC(2026, 11, 25, 13, 0, 0);
const DATE = "2026-12-25";

const progress = (overrides: Partial<RuterProgress> = {}): RuterProgress => ({
  latitude: 59.9119,
  longitude: 10.7504,
  status: "IN_PROGRESS",
  atQuay: false,
  serviceJourneyId: "RUT:ServiceJourney:a",
  stopPositionInJourney: 2,
  ...overrides,
});

/** Stops due north of each other, a minute apart, with the bus due at 0 now */
const calls: TripCall[] = [0, 1, 2, 3].map((position) => {
  const at = new Date(NOW + position * 60_000);
  return {
    position,
    quayId: `NSR:Quay:${position}`,
    name: `Stop ${position}`,
    platform: null,
    latitude: 59.91 + position * 0.004,
    longitude: 10.75,
    aimedArrival: at,
    expectedArrival: at,
    expectedDeparture: at,
    actualArrival: null,
    actualDeparture: null,
    realtime: true,
    cancelled: false,
    situations: [],
  };
});

describe("toRuterPosition", () => {
  const at = new Date(NOW);

  it("doesn't say a bus has been at a stop it's on its way to", () => {
    // The stream says stop 2 from when the bus leaves stop 1
    const bus = toRuterPosition(progress(), at);
    assert.equal(bus?.lastStopPosition, 1);
    assert.equal(bus?.atStop, false);
    assert.equal(getBusProgress(calls, 2, bus, NOW)?.status, "approaching");

    const there = toRuterPosition(progress({ atQuay: true }), at);
    assert.equal(there?.lastStopPosition, 2);
    assert.equal(getBusProgress(calls, 2, there, NOW)?.status, "here");

    const left = toRuterPosition(progress({ stopPositionInJourney: 3 }), at);
    assert.equal(getBusProgress(calls, 2, left, NOW)?.status, "departed");
  });

  it("has a bus at its first and last stop", () => {
    const first = progress({ status: "AT_ORIGIN", stopPositionInJourney: 0 });
    assert.equal(toRuterPosition(first, at)?.lastStopPosition, 0);
    const last = progress({ status: "COMPLETED", stopPositionInJourney: 3 });
    assert.equal(toRuterPosition(last, at)?.lastStopPosition, 3);
    assert.equal(toRuterPosition(last, at)?.atStop, true);
  });

  it("leaves out buses that haven't started, and new kinds of status", () => {
    for (const status of ["NOT_STARTED", "UNASSIGNED", "UNKNOWN", "NEW"]) {
      assert.equal(toRuterPosition(progress({ status }), at), null);
    }
  });

  it("goes by the times on a detour, but still shows where the bus is", () => {
    const bus = toRuterPosition(progress({ status: "OFF_ROUTE" }), at);
    assert.equal(bus?.latitude, 59.9119);
    assert.equal(getBusProgress(calls, 2, bus, NOW)?.hasPosition, false);
  });

  it("fills the progress bar by how far the bus has come", () => {
    // A quarter of the way from stop 1 to stop 2
    const bus = toRuterPosition(
      progress({ latitude: 59.915, longitude: 10.75 }),
      at,
    );
    const segment = getBusProgress(calls, 2, bus, NOW)?.segment;
    assert.ok(segment);
    const filled = (NOW - segment.start) / (segment.end - segment.start);
    assert.ok(Math.abs(filled - 0.25) < 0.01, `${filled}`);
  });
});

/** Ruter's stream, as far as the app can tell */
class FakeSocket {
  static all: FakeSocket[] = [];
  static get last() {
    return FakeSocket.all[FakeSocket.all.length - 1];
  }
  sent: { type: string; id?: string; payload?: unknown }[] = [];
  isClosed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.isClosed = true;
  }
  say(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  accept() {
    this.onopen?.();
    this.say({ type: "connection_ack" });
  }
  subscriptions(type = "subscribe") {
    return this.sent.filter((message) => message.type === type);
  }
  position(journeyId: string, overrides: Partial<RuterProgress> = {}) {
    const { id } =
      this.subscriptions().find((message) =>
        JSON.stringify(message).includes(journeyId),
      ) ?? {};
    const vehicleProgress = progress({
      serviceJourneyId: journeyId,
      ...overrides,
    });
    this.say({ type: "next", id, payload: { data: { vehicleProgress } } });
  }
}

describe("fetchRuterVehicle", () => {
  const realSocket = globalThis.WebSocket;
  // Goes on from one test to the next, like the connection does
  let now = NOW;

  beforeEach(() => {
    FakeSocket.all = [];
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
    mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now });
  });

  afterEach(() => {
    // Nobody asks any more, so everything is cleaned up
    mock.timers.tick(2 * 60_000);
    now = Date.now();
    mock.timers.reset();
    globalThis.WebSocket = realSocket;
  });

  it("waits for the first position, and has the latest right away after", async () => {
    const id = "RUT:ServiceJourney:first";
    const first = fetchRuterVehicle(id, DATE);
    FakeSocket.last.accept();
    FakeSocket.last.position(id);
    assert.equal((await first)?.latitude, 59.9119);

    FakeSocket.last.position(id, { latitude: 59.92 });
    assert.equal((await fetchRuterVehicle(id, DATE))?.latitude, 59.92);
    assert.equal(FakeSocket.all.length, 1);
    assert.equal(FakeSocket.last.subscriptions().length, 1);
  });

  it("only waits once for a trip without a position, like the metro", async () => {
    const id = "RUT:ServiceJourney:metro";
    const first = fetchRuterVehicle(id, DATE);
    FakeSocket.last.accept();
    mock.timers.tick(2_000);
    assert.equal(await first, null);
    // No time passes here, so this would never be done if it waited
    assert.equal(await fetchRuterVehicle(id, DATE), null);
  });

  it("knows a position that's only repeated isn't new", async () => {
    const id = "RUT:ServiceJourney:frozen";
    const first = fetchRuterVehicle(id, DATE);
    FakeSocket.last.accept();
    FakeSocket.last.position(id);
    await first;
    const age = async (seconds: number) => {
      for (let i = 0; i < seconds; i++) {
        mock.timers.tick(1000);
        FakeSocket.last.position(id);
        await fetchRuterVehicle(id, DATE);
      }
      const bus = await fetchRuterVehicle(id, DATE);
      return Date.now() - (bus?.updatedAt.getTime() ?? 0);
    };
    // Standing at a red light
    assert.equal(await age(25), 0);
    // The GPS has likely stopped working
    assert.equal(await age(15), 40_000);
  });

  it("stops listening when nobody asks any more", async () => {
    const id = "RUT:ServiceJourney:unused";
    const first = fetchRuterVehicle(id, DATE);
    const socket = FakeSocket.last;
    socket.accept();
    socket.position(id);
    await first;
    mock.timers.tick(20_000);
    assert.equal(socket.subscriptions("complete").length, 1);
    assert.equal(socket.isClosed, true);
  });

  it("connects again after it's cut off, but not right away", async () => {
    const id = "RUT:ServiceJourney:cut-off";
    const first = fetchRuterVehicle(id, DATE);
    FakeSocket.last.accept();
    FakeSocket.last.position(id);
    await first;
    FakeSocket.last.onclose?.({ code: 1006 });
    // Still the last one known, without a connection
    assert.ok(await fetchRuterVehicle(id, DATE));
    assert.equal(FakeSocket.all.length, 1);

    mock.timers.tick(4_000);
    const next = fetchRuterVehicle(id, DATE);
    assert.equal(FakeSocket.all.length, 2);
    FakeSocket.last.accept();
    FakeSocket.last.position(id, { latitude: 59.93 });
    assert.equal((await next)?.latitude, 59.93);
  });

  it("replaces a connection that went quiet, like after the app was paused", async () => {
    const id = "RUT:ServiceJourney:paused";
    const first = fetchRuterVehicle(id, DATE);
    const socket = FakeSocket.last;
    socket.accept();
    mock.timers.tick(2_000);
    await first;
    mock.timers.tick(13_000);
    // Asked if it's still there, as nothing is heard about the trip
    void fetchRuterVehicle(id, DATE);
    assert.equal(socket.subscriptions("ping").length, 1);
    mock.timers.tick(14_000);
    await fetchRuterVehicle(id, DATE);
    mock.timers.tick(4_000);
    void fetchRuterVehicle(id, DATE);
    assert.equal(socket.isClosed, true);
    assert.equal(FakeSocket.all.length, 2);
  });

  // Last, as it isn't tried again for an hour
  it("gives up without waiting when the app version is refused", async () => {
    const id = "RUT:ServiceJourney:refused";
    const first = fetchRuterVehicle(id, DATE);
    FakeSocket.last.onopen?.();
    FakeSocket.last.onclose?.({ code: 4403 });
    assert.equal(await first, null);
    mock.timers.tick(10 * 60_000);
    assert.equal(await fetchRuterVehicle(id, DATE), null);
    assert.equal(FakeSocket.all.length, 1);
  });
});
