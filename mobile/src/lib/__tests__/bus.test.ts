import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatClock,
  metresBetween,
  parseSituations,
  TRONDHEIM,
} from "../bus-utils";
import {
  type ActiveVehicle,
  getBusProgress,
  type TripCall,
  type VehiclePosition,
} from "../entur";
import {
  estimatePlan,
  findBoardedVehicle,
  getNextStop,
  getStep,
  remainingMetres,
  withRide,
} from "../journey-logic";
import { buildReport, replayBaseline } from "../journey-report";
import {
  getBusApproachPath,
  getCamera,
  getDots,
  getLegShape,
  getTappedRoute,
} from "../route-shape";
import {
  computeSightline,
  correctSightline,
  decodePolyline,
  getDistanceToStop,
} from "../sightline";
import {
  asTightTrip,
  tightnessAt,
  type TripLeg,
  type TripPattern,
} from "../trip-planner";
import { planChainByArrival } from "../trip-chain";

function makeCall(
  position: number,
  name: string,
  minuteOffset: number,
  overrides: Partial<TripCall> = {},
): TripCall {
  const base = Date.UTC(2026, 10, 22, 12, 0, 0);
  const t = new Date(base + minuteOffset * 60_000);
  return {
    position,
    quayId: `NSR:Quay:${position}`,
    name,
    platform: null,
    latitude: TRONDHEIM.latitude + position * 0.002,
    longitude: TRONDHEIM.longitude,
    aimedArrival: t,
    expectedArrival: t,
    expectedDeparture: t,
    actualArrival: null,
    actualDeparture: null,
    realtime: true,
    cancelled: false,
    situations: [],
    ...overrides,
  };
}

describe("bus-utils", () => {
  it("computes accurate haversine distance", () => {
    const a = { latitude: 63.4305, longitude: 10.3951 };
    const b = { latitude: 63.4395, longitude: 10.3951 }; // ~1 km north
    const dist = metresBetween(a, b);
    assert.ok(dist > 990 && dist < 1010, `expected ~1000m, got ${dist}`);
  });

  it("formats clock times consistently", () => {
    const d = new Date(2026, 10, 22, 9, 5, 0);
    assert.equal(formatClock(d), "09:05");
    assert.equal(formatClock(d.getTime()), "09:05");
  });

  it("deduplicates and prefers English/Norwegian situations", () => {
    const situations = parseSituations([
      {
        id: "s1",
        summary: [
          { value: "Omkjøring", language: "no" },
          { value: "Detour on line 3", language: "en" },
        ],
        description: [{ value: "Roadworks at Torvet", language: "en" }],
      },
      {
        id: "s1",
        summary: [{ value: "Duplicate", language: "en" }],
      },
    ]);
    assert.equal(situations.length, 1);
    assert.equal(situations[0].summary, "Detour on line 3");
    assert.equal(situations[0].description, "Roadworks at Torvet");
  });
});

describe("arrive-by chain", () => {
  const base = Date.UTC(2026, 10, 22, 11, 58);
  const place = (name: string) => ({
    name,
    detail: null,
    latitude: 63.43,
    longitude: 10.39,
  });
  const pattern = (start: number, end: number): TripPattern => ({
    start,
    end,
    legs: [],
  });

  it("plans backwards from the destination, through travel and stays", async () => {
    const arriveBy = base + 83 * 60_000; // 13:21
    const calls: { from: string; to: string; when: number }[] = [];
    const chain = await planChainByArrival(
      [
        { place: place("A"), minutes: 5, stopoverId: "a" },
        { place: place("B"), minutes: 10, stopoverId: "b" },
        { place: place("Destination"), minutes: 0, stopoverId: null },
      ],
      arriveBy,
      async (from, to, when) => {
        calls.push({ from: from.name, to: to.name, when });
        return from.name === "B"
          ? pattern(base + 62 * 60_000, base + 80 * 60_000) // 13:00-13:18
          : pattern(base + 42 * 60_000, base + 50 * 60_000); // 12:40-12:48
      },
    );

    // From the destination backwards, each by when the next one must leave
    assert.deepEqual(
      calls.map((call) => `${call.from}>${call.to}`),
      ["B>Destination", "A>B"],
    );
    assert.equal(calls[0].when, arriveBy);
    assert.equal(calls[1].when, base + 52 * 60_000); // 13:00 less 10 min at B

    // At A by 12:35, not the 13:06 left by subtracting only the stays
    assert.equal(chain.requiredAt, base + 37 * 60_000);
    assert.ok(chain.requiredAt < arriveBy - 15 * 60_000);

    assert.deepEqual(
      chain.later.map((part) => `${part.from.name}>${part.to.name}`),
      ["A>B", "B>Destination"],
    );
    assert.deepEqual(
      chain.later.map((part) => part.minutes),
      [5, 10],
    );
    assert.deepEqual(
      chain.later.map((part) => part.stopoverId),
      ["a", "b"],
    );
    assert.equal(chain.arrival, base + 80 * 60_000);
  });

  it("gives no required time when a part can't be found", async () => {
    const chain = await planChainByArrival(
      [
        { place: place("A"), minutes: 5, stopoverId: "a" },
        { place: place("B"), minutes: 10, stopoverId: "b" },
        { place: place("Destination"), minutes: 0, stopoverId: null },
      ],
      base + 83 * 60_000,
      async (from) =>
        from.name === "B"
          ? pattern(base + 62 * 60_000, base + 80 * 60_000)
          : null,
    );

    assert.equal(chain.requiredAt, null);
    assert.equal(chain.arrival, base + 80 * 60_000);
  });
});

describe("getBusProgress", () => {
  const base = Date.UTC(2026, 10, 22, 12, 0, 0);

  it("does not let stale vehicle.atStop overwrite confirmed actualDeparture", () => {
    const calls = [
      makeCall(0, "Start", 0, {
        actualArrival: new Date(base),
        actualDeparture: new Date(base + 10_000),
      }),
      makeCall(1, "Your Stop", 3, {
        actualArrival: new Date(base + 180_000),
        actualDeparture: new Date(base + 195_000),
      }),
    ];
    const staleVehicle: VehiclePosition = {
      lastStopPosition: 1,
      atStop: true,
      progressToNext: 0,
      latitude: calls[1].latitude!,
      longitude: calls[1].longitude!,
      updatedAt: new Date(base + 185_000),
    };
    const progress = getBusProgress(calls, 1, staleVehicle, base + 200_000);
    assert.equal(progress?.status, "departed");
  });

  it("waits to fill progress bar while vehicle is still standing at previousStop", () => {
    const calls = [
      makeCall(0, "Prev", 0, {
        expectedDeparture: new Date(base + 30_000),
        actualArrival: new Date(base),
      }),
      makeCall(1, "Mine", 3),
    ];
    const vehicle: VehiclePosition = {
      lastStopPosition: 0,
      atStop: true,
      progressToNext: 0,
      latitude: calls[0].latitude!,
      longitude: calls[0].longitude!,
      updatedAt: new Date(base + 5_000),
    };
    const progress = getBusProgress(calls, 1, vehicle, base + 5_000);
    assert.equal(progress?.status, "approaching");
    assert.equal(progress?.segment?.start, base + 30_000);
  });

  it("returns cancelled when target stop is cancelled", () => {
    const calls = [
      makeCall(0, "Prev", 0),
      makeCall(1, "Mine", 3, { cancelled: true }),
    ];
    const progress = getBusProgress(calls, 1, null, base);
    assert.equal(progress?.status, "cancelled");
  });

  it("keeps a timetable-only bus for five minutes after it should have left", () => {
    const calls = [
      makeCall(0, "Prev", -2, { realtime: false }),
      makeCall(1, "Mine", 3, { realtime: false }),
    ];
    const departure = calls[1].expectedDeparture.getTime();

    const afterTwoMinutes = getBusProgress(
      calls,
      1,
      null,
      departure + 2 * 60_000,
    );
    assert.equal(afterTwoMinutes?.status, "approaching");
    assert.equal(afterTwoMinutes?.noLive, true);

    const justWithinGrace = getBusProgress(
      calls,
      1,
      null,
      departure + 5 * 60_000 - 1,
    );
    assert.equal(justWithinGrace?.status, "approaching");

    const afterGrace = getBusProgress(
      calls,
      1,
      null,
      departure + 5 * 60_000,
    );
    assert.equal(afterGrace?.status, "departed");
  });

  it("does not mark a live-GPS bus as departed at timetable time when stop.realtime is false", () => {
    const calls = [
      makeCall(0, "Start", -5, { realtime: false }),
      makeCall(1, "Mid", -3, { realtime: false }),
      makeCall(2, "Mine", -1, { realtime: false }),
    ];
    const vehicle: VehiclePosition = {
      lastStopPosition: 0,
      stopPointRef: "NSR:Quay:0",
      atStop: false,
      progressToNext: 0.4,
      latitude: calls[0].latitude!,
      longitude: calls[0].longitude!,
      updatedAt: new Date(base),
    };
    const progress = getBusProgress(calls, 2, vehicle, base);
    assert.equal(progress?.status, "coming");
    assert.equal(progress?.stopsAway, 2);
  });

  it("resolves vehicle stop position from stopPointRef when order is missing", () => {
    const calls = [
      makeCall(0, "A", 0),
      makeCall(1, "B", 2),
      makeCall(2, "C", 4),
    ];
    const vehicle: VehiclePosition = {
      lastStopPosition: -1,
      stopPointRef: "NSR:Quay:1",
      atStop: false,
      progressToNext: 0.5,
      latitude: calls[1].latitude!,
      longitude: calls[1].longitude!,
      updatedAt: new Date(base + 150_000),
    };
    const progress = getBusProgress(calls, 2, vehicle, base + 150_000);
    assert.equal(progress?.status, "approaching");
    assert.equal(progress?.stopsAway, 1);
  });
});

describe("journey-logic", () => {
  const base = Date.UTC(2026, 10, 22, 12, 0, 0);

  const busLeg: TripLeg = {
    mode: "bus",
    rented: false,
    network: null,
    from: {
      name: "Stop A",
      latitude: TRONDHEIM.latitude,
      longitude: TRONDHEIM.longitude,
      quayId: "NSR:Quay:0",
      platform: "P1",
    },
    to: {
      name: "Stop B",
      latitude: TRONDHEIM.latitude + 0.002,
      longitude: TRONDHEIM.longitude,
      quayId: "NSR:Quay:1",
      platform: null,
    },
    start: base,
    end: base + 180_000,
    realtime: true,
    distance: 500,
    line: "3",
    headsign: "Lohove",
    journeyId: "ATB:ServiceJourney:3_1",
    date: "2026-11-22",
    fromPosition: 0,
    toPosition: 1,
    geometry: "_p~iF~ps|U_ulLnnqC",
    stops: [],
  };

  it("withRide drops stale geometry and preserves platform when extended past original stop", () => {
    const calls = [
      makeCall(0, "Stop A", 0, {
        actualDeparture: new Date(base),
      }),
      makeCall(1, "Stop B", 3, {
        actualDeparture: new Date(base + 180_000),
      }),
      makeCall(2, "Stop C", 6, { platform: "P2" }),
    ];
    const next = getNextStop(busLeg, calls, null, base + 190_000);
    assert.ok(next);
    assert.equal(next.call.position, 2);

    const onwards: TripPattern = {
      start: base + 360_000,
      end: base + 600_000,
      legs: [
        {
          ...busLeg,
          mode: "foot",
          journeyId: null,
          line: null,
          fromPosition: null,
          toPosition: null,
          start: base + 360_000,
          end: base + 600_000,
        },
      ],
    };
    const merged = withRide(busLeg, onwards, next, calls);
    assert.equal(merged.legs[0].to.name, "Stop C");
    assert.equal(merged.legs[0].to.platform, "P2");
    assert.equal(merged.legs[0].geometry, null);
    assert.equal(merged.legs[0].stops?.length, 1);
  });

  it("getStep renders scheduled waiting step and bike vehicleMode", () => {
    const plan: TripPattern = {
      start: base + 900_000,
      end: base + 1_800_000,
      legs: [
        {
          ...busLeg,
          mode: "bicycle",
          rented: true,
          network: "Bysykkel",
          journeyId: null,
          line: null,
        },
      ],
    };
    const scheduledStep = getStep({
      destination: "Gløshaugen",
      plan,
      legIndex: 0,
      isRiding: false,
      location: TRONDHEIM,
      staying: null,
      scheduled: { mode: "arriveBy", time: base + 1_800_000 },
      isWaitingToLeave: true,
      bus: null,
      hasArrived: false,
      problem: null,
    });
    assert.equal(scheduledStep.kind, "scheduled");
    assert.equal(scheduledStep.countdownLabel, "Leave in");

    const bikeStep = getStep({
      destination: "Gløshaugen",
      plan,
      legIndex: 0,
      isRiding: false,
      location: TRONDHEIM,
      staying: null,
      bus: null,
      hasArrived: false,
      problem: null,
    });
    assert.equal(bikeStep.kind, "rental");
    assert.equal(bikeStep.vehicleMode, "bicycle");
  });

  it("shows the next bus's progress and sightline while walking", () => {
    const walk: TripLeg = {
      ...busLeg,
      mode: "foot",
      journeyId: null,
      line: null,
      headsign: null,
      date: null,
      fromPosition: null,
      toPosition: null,
      to: { ...busLeg.from },
      start: base,
      end: base + 120_000,
      distance: 220,
    };
    const nextBus: TripLeg = {
      ...busLeg,
      from: { ...busLeg.from },
      to: { ...busLeg.to },
      fromPosition: 1,
      toPosition: 2,
      start: base + 300_000,
      end: base + 900_000,
    };
    const plan: TripPattern = {
      start: walk.start,
      end: nextBus.end,
      legs: [walk, nextBus],
    };
    const calls = [
      makeCall(0, "Previous stop", -1, {
        actualArrival: new Date(base + 10_000),
        expectedDeparture: new Date(base + 60_000),
      }),
      makeCall(1, "Stop A", 5),
      makeCall(2, "Stop B", 12),
    ];
    const vehicle: VehiclePosition = {
      lastStopPosition: 0,
      atStop: true,
      progressToNext: 0,
      latitude: calls[0].latitude!,
      longitude: calls[0].longitude!,
      updatedAt: new Date(base + 15_000),
    };
    const progress = getBusProgress(calls, 1, vehicle, base + 20_000);
    assert.equal(progress?.status, "approaching");

    const step = getStep({
      destination: "Gløshaugen",
      plan,
      legIndex: 0,
      isRiding: false,
      location: walk.to,
      staying: null,
      bus: { progress: progress!, inSight: true },
      hasArrived: false,
      problem: null,
      hasSetOff: true,
      walkSpeed: 1.3,
      now: base + 20_000,
    });
    assert.equal(step.kind, "walk");
    assert.equal(step.inSight, true);
    assert.deepEqual(step.progress, progress?.segment);
    assert.equal(step.secondaryCountdownTo, base + 300_000);
    assert.equal(step.secondaryCountdownLabel, "Line 3 leaves in");
  });

  it("estimatePlan detects broken connection when walk arrives after bus departs", () => {
    const walkLeg: TripLeg = {
      ...busLeg,
      mode: "foot",
      journeyId: null,
      line: null,
      start: base,
      end: base + 600_000, // 10 min walk
    };
    const pattern: TripPattern = {
      start: base,
      end: base + 900_000,
      legs: [walkLeg, { ...busLeg, start: base + 300_000, end: base + 900_000 }],
    };
    const result = estimatePlan(
      pattern,
      0,
      false,
      null,
      base,
      () => ({ depart: base + 300_000, arrive: base + 900_000, cancelled: false }),
    );
    assert.ok(result.broken?.includes("won’t make line 3"));
  });

  it("keeps a no-live connection open for its five-minute grace", () => {
    const walkLeg: TripLeg = {
      ...busLeg,
      mode: "foot",
      journeyId: null,
      line: null,
      start: base,
      // A short remaining walk, so the bus's own grace is what's tested
      end: base + 30_000,
    };
    const depart = base + 300_000;
    const pattern: TripPattern = {
      start: base,
      end: base + 900_000,
      legs: [walkLeg, { ...busLeg, start: depart, end: base + 900_000 }],
    };
    const times = {
      depart,
      arrive: base + 900_000,
      cancelled: false,
      realtime: false,
    };

    const within = estimatePlan(
      pattern,
      0,
      false,
      null,
      depart + 4 * 60_000,
      () => times,
    );
    assert.equal(within.broken, null);

    const after = estimatePlan(
      pattern,
      0,
      false,
      null,
      depart + 5 * 60_000 + 1,
      () => times,
    );
    assert.ok(after.broken?.includes("won’t make line 3"));
  });

  it("marks a no-live bus that may have left in the waiting step", () => {
    const calls = [
      makeCall(0, "Before", -2, { realtime: false }),
      makeCall(1, "Stop A", 3, { realtime: false }),
    ];
    const departure = calls[1].expectedDeparture.getTime();
    const progress = getBusProgress(
      calls,
      1,
      null,
      departure + 2 * 60_000,
    );
    const step = getStep({
      destination: "Gløshaugen",
      plan: { start: base, end: base + 900_000, legs: [busLeg] },
      legIndex: 0,
      isRiding: false,
      location: null,
      staying: null,
      bus: { progress: progress!, inSight: false },
      hasArrived: false,
      problem: null,
      now: departure + 2 * 60_000,
    });

    assert.equal(step.kind, "wait");
    assert.equal(step.noLiveTracking, true);
    assert.equal(step.mayHaveLeft, true);
    assert.equal(step.countdownLabel, "Scheduled in");
  });

  it("finds another bus near you, but not the planned one", () => {
    const now = base;
    const location = {
      latitude: TRONDHEIM.latitude,
      longitude: TRONDHEIM.longitude,
    };
    const vehicle = (
      journeyId: string,
      offset: number,
      ageMs: number,
      date: string | null = "2026-11-22",
    ): ActiveVehicle => ({
      journeyId,
      date,
      lastStopPosition: 4,
      atStop: false,
      progressToNext: 0.5,
      latitude: TRONDHEIM.latitude + offset,
      longitude: TRONDHEIM.longitude,
      updatedAt: new Date(now - ageMs),
    });
    const planned = vehicle("ATB:ServiceJourney:70_1", 0.0002, 0);
    const other = vehicle("ATB:ServiceJourney:20_1", 0.0012, 0);
    const stale = vehicle("ATB:ServiceJourney:11_1", 0.0001, 31_000);
    const undated = vehicle("ATB:ServiceJourney:3_1", 0.0001, 0, null);

    const match = findBoardedVehicle(
      [planned, other, stale, undated],
      location,
      now,
      { excludeJourneyId: planned.journeyId },
    );
    assert.equal(match?.vehicle.journeyId, other.journeyId);
  });

  it("allows for a bus that has moved since its position was sent", () => {
    const now = base;
    const location = {
      latitude: TRONDHEIM.latitude,
      longitude: TRONDHEIM.longitude,
    };
    const bus = (ageMs: number): ActiveVehicle => ({
      journeyId: "ATB:ServiceJourney:20_1",
      date: "2026-11-22",
      lastStopPosition: 4,
      atStop: false,
      progressToNext: 0.5,
      // About 335 m away, which is too far unless it has been moving
      latitude: TRONDHEIM.latitude + 0.003,
      longitude: TRONDHEIM.longitude,
      updatedAt: new Date(now - ageMs),
    });

    assert.ok(findBoardedVehicle([bus(20_000)], location, now));
    assert.equal(findBoardedVehicle([bus(40_000)], location, now), null);
  });

  it("withRide merges staying on the same bus even when Entur prepends a tiny walk leg", () => {
    const calls = [
      makeCall(0, "Stop A", 0, { actualDeparture: new Date(base) }),
      makeCall(1, "Stop B", 3),
      makeCall(2, "Stop C", 6),
    ];
    const next = getNextStop(busLeg, calls, null, base + 60_000)!;
    const tinyWalk: TripLeg = {
      ...busLeg,
      mode: "foot",
      journeyId: null,
      line: null,
      distance: 15,
      fromPosition: null,
      toPosition: null,
      start: base + 180_000,
      end: base + 190_000,
    };
    const stayOnSameBus: TripLeg = {
      ...busLeg,
      fromPosition: 1,
      toPosition: 2,
      to: { ...busLeg.to, name: "Stop C", quayId: "NSR:Quay:2" },
      start: base + 190_000,
      end: base + 360_000,
    };
    const merged = withRide(
      busLeg,
      { start: base + 180_000, end: base + 360_000, legs: [tinyWalk, stayOnSameBus] },
      next,
      calls,
    );
    assert.equal(merged.legs.length, 1);
    assert.equal(merged.legs[0].journeyId, busLeg.journeyId);
    assert.equal(merged.legs[0].toPosition, 2);
  });

  it("remainingMetres does not artificially cap distance when far off-route", () => {
    const shortWalk: TripLeg = {
      ...busLeg,
      mode: "foot",
      journeyId: null,
      line: null,
      from: { ...busLeg.from, latitude: 63.43, longitude: 10.39 },
      to: { ...busLeg.to, latitude: 63.431, longitude: 10.39 }, // ~111 m north
      distance: 120,
    };
    const farAway = { latitude: 63.415, longitude: 10.39 }; // ~1.7 km away
    const left = remainingMetres(shortWalk, farAway);
    assert.ok(left > 1600, `expected >1600m when 1.7km away, got ${left}`);
  });
});

describe("tight routes", () => {
  const base = Date.UTC(2026, 10, 22, 12, 0, 0);
  const stop = (name: string, quayId: string) => ({
    name,
    latitude: TRONDHEIM.latitude,
    longitude: TRONDHEIM.longitude,
    quayId,
    platform: null,
  });
  const routeWith = (walkSeconds: number, busStartsInSeconds: number) => {
    const walk: TripLeg = {
      mode: "foot",
      rented: false,
      network: null,
      from: stop("Here", "q0"),
      to: stop("Stop", "q1"),
      start: base,
      end: base + walkSeconds * 1000,
      realtime: false,
      distance: 600,
      line: null,
      lineRef: null,
      submode: null,
      headsign: null,
      journeyId: null,
      date: null,
      fromPosition: null,
      toPosition: null,
      geometry: null,
      stops: [],
      aimedStart: null,
      aimedEnd: null,
    };
    const bus: TripLeg = {
      ...walk,
      mode: "bus",
      from: stop("Stop", "q1"),
      to: stop("Destination", "q2"),
      start: base + busStartsInSeconds * 1000,
      end: base + (busStartsInSeconds + 300) * 1000,
      realtime: true,
      distance: 1000,
      line: "3",
      lineRef: "ATB:Line:3",
      journeyId: "ATB:ServiceJourney:3_1",
      date: "2026-11-22",
      fromPosition: 0,
      toPosition: 1,
      aimedStart: base + busStartsInSeconds * 1000,
      aimedEnd: base + (busStartsInSeconds + 300) * 1000,
    };
    return {
      walk,
      bus,
      pattern: { start: walk.start, end: bus.end, legs: [walk, bus] },
    };
  };

  it("flags a route missed by a little when walking at your real pace", () => {
    // 600 m at 1.2 m/s is 500 s. The bus leaves 40 s BEFORE you arrive (at 460 s).
    const { pattern } = routeWith(500, 460);
    const missed = tightnessAt(pattern, 1.2);
    assert.equal(missed?.index, 1);
    assert.equal(missed?.line, "3");
    assert.equal(missed?.shortMs, 40_000);
  });

  it("leaves out a route missed by more than a couple of minutes", () => {
    // 600 m at 1.2 m/s is 500 s. Bus leaves 150 s before you arrive -> too far gone.
    const { pattern } = routeWith(500, 350);
    assert.equal(tightnessAt(pattern, 1.2), null);
  });

  it("leaves out routes you already catch or are within the 30 s grace at the stop", () => {
    // Bus leaves 40 s after arrival (catchable at normal pace)
    assert.equal(tightnessAt(routeWith(500, 540).pattern, 1.2), null);
    // Bus leaves 20 s before arrival (within 30 s grace)
    assert.equal(tightnessAt(routeWith(500, 480).pattern, 1.2), null);
    // Bus leaves 30 s before arrival (at exact grace boundary)
    assert.equal(tightnessAt(routeWith(500, 470).pattern, 1.2), null);
  });

  it("doesn't treat a rented ride as walking pace", () => {
    const { walk, bus, pattern } = routeWith(500, 460);
    const rented = { ...walk, rented: true, mode: "bicycle" };
    assert.equal(tightnessAt({ ...pattern, legs: [rented, bus] }, 1.2), null);
  });

  it("keeps a chosen tight route open while you can still make it", () => {
    // Arrive at 10:00, bus leaves at 9:15, so 45 s short
    const { pattern } = routeWith(600, 555);
    const withoutGrace = estimatePlan(pattern, 0, false, null, base, () => ({
      depart: pattern.legs[1].start,
      arrive: pattern.legs[1].end,
      cancelled: false,
    }));
    assert.ok(withoutGrace.broken?.includes("won’t make line 3"));

    const withGrace = estimatePlan(
      {
        ...pattern,
        legs: [pattern.legs[0], { ...pattern.legs[1], tightMs: 45_000 }],
      },
      0,
      false,
      null,
      base,
      () => ({
        depart: pattern.legs[1].start,
        arrive: pattern.legs[1].end,
        cancelled: false,
      }),
    );
    assert.equal(withGrace.broken, null);
  });

  it("only marks a route when its bus is at least two minutes late", () => {
    const { walk, bus, pattern } = routeWith(500, 460);
    assert.equal(asTightTrip(pattern, 1.2), null);

    const slightlyLate = {
      ...pattern,
      legs: [walk, { ...bus, aimedStart: bus.start - 90_000 }],
    };
    assert.equal(asTightTrip(slightlyLate, 1.2), null);

    const late = {
      ...pattern,
      legs: [walk, { ...bus, aimedStart: bus.start - 120_000 }],
    };
    assert.equal(asTightTrip(late, 1.2)?.legs[1].tightMs, 40_000);
  });

  it("leaves out a tight route that ends much later than the one picked", () => {
    const { walk, bus, pattern } = routeWith(500, 460);
    const late = {
      ...pattern,
      legs: [walk, { ...bus, aimedStart: bus.start - 120_000 }],
    };
    assert.equal(
      asTightTrip(late, 1.2, { benchmarkEnd: pattern.end - 5 * 60_000 }),
      null,
    );
  });
});

describe("journey-report", () => {
  const base = Date.UTC(2026, 10, 22, 12, 0, 0);

  it("builds a faster verdict when switching beat the baseline bus", () => {
    const leg: TripLeg = {
      mode: "bus",
      rented: false,
      network: null,
      from: { ...TRONDHEIM, name: "A", quayId: "q0", platform: null },
      to: { ...TRONDHEIM, name: "B", quayId: "q1", platform: null },
      start: base,
      end: base + 600_000,
      realtime: true,
      distance: 1000,
      line: "3",
      headsign: "Lohove",
      journeyId: "ATB:1",
      date: "2026-11-22",
      fromPosition: 0,
      toPosition: 1,
    };
    const calls = [
      makeCall(0, "A", 5, {
        actualDeparture: new Date(base + 300_000),
      }),
      makeCall(1, "B", 15, {
        actualArrival: new Date(base + 900_000),
      }),
    ];
    const baseline = {
      madeAt: base,
      arrival: base + 600_000,
      parts: [{ pattern: { legs: [leg], start: base, end: base + 600_000 }, stayAt: null, stayMinutes: 0 }],
    };
    const replay = replayBaseline(baseline, () => calls);
    assert.equal(replay.isFinal, true);
    assert.equal(replay.arrival, base + 900_000);

    const report = buildReport({
      destination: "B",
      startedAt: base,
      arrivedAt: base + 600_000,
      baseline,
      activities: [{ kind: "ride", text: "Line 10 to B", line: "10", start: base, end: base + 600_000 }],
      changes: [{ at: base + 60_000, kind: "switch", text: "Switched to line 10", reason: "5 min faster" }],
      getCalls: () => calls,
    });
    assert.equal(report.isBetter, true);
    assert.equal(report.differenceMs, -300_000);
  });
});

describe("sightline & route-shape", () => {
  it("ignores outlier earlier stop during computeSightline and compensates GPS lag", async () => {
    // Straight 500m north-south road
    const route = [
      { latitude: 63.430, longitude: 10.395 },
      { latitude: 63.435, longitude: 10.395 },
    ];
    const stops = [
      { latitude: 63.4305, longitude: 10.395 },
      { latitude: 63.480, longitude: 10.500 }, // Bad outlier quay coordinate far off route
      { latitude: 63.4345, longitude: 10.395 },
    ];
    const sightline = await computeSightline(
      "q2/q1",
      route,
      stops,
      { seenAt: null, hiddenAt: null },
      async (_source, pts) => pts.map(() => 10), // flat ground/surface
    );
    assert.ok(sightline);
    assert.ok(sightline.distance >= 400);

    const busPos = { latitude: 63.433, longitude: 10.395 };
    const rawDist = getDistanceToStop(sightline, busPos)!;
    const lagDist = getDistanceToStop(sightline, busPos, {
      ageMs: 10_000,
      atStop: false,
    })!;
    assert.ok(lagDist < rawDist - 70, `expected GPS age compensation: ${rawDist} -> ${lagDist}`);

    const adjusted = correctSightline(sightline, false, 150);
    assert.equal(adjusted.distance, 140);
  });

  it("decodes polylines and builds leg shape & route tap detection", () => {
    const decoded = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    assert.equal(decoded.length, 3);

    const leg: TripLeg = {
      mode: "bus",
      rented: false,
      network: null,
      from: { latitude: 63.43, longitude: 10.39, name: "A", quayId: null, platform: null },
      to: { latitude: 63.44, longitude: 10.39, name: "C", quayId: null, platform: null },
      start: 0,
      end: 1000,
      realtime: false,
      distance: 1000,
      line: "3",
      headsign: null,
      journeyId: "j1",
      date: "2026-11-22",
      fromPosition: 0,
      toPosition: 2,
      geometry: null,
      stops: [{ name: "B", latitude: 63.435, longitude: 10.39 }],
    };
    const shape = getLegShape(leg);
    assert.equal(shape.path.length, 3);

    const dots = getDots(shape.path, 200);
    assert.ok(dots.length >= 5);

    const cam = getCamera(shape.path);
    assert.ok(cam && cam.zoom > 10);

    const tapped = getTappedRoute(
      { latitude: 63.435, longitude: 10.40 },
      shape.path,
      [[{ latitude: 63.43, longitude: 10.40 }, { latitude: 63.44, longitude: 10.40 }]],
      50,
    );
    assert.equal(tapped, 0);
  });

  it("cuts the bus route from where it is to the stop it picks you up at", () => {
    const route = Array.from({ length: 11 }, (_, index) => ({
      latitude: 63.43 + index * 0.001,
      longitude: 10.39,
    }));
    const calls = [
      makeCall(0, "A", 0, { ...route[0] }),
      makeCall(1, "B", 2, { ...route[5] }),
      makeCall(2, "Pickup", 4, { ...route[10] }),
    ];
    const approach = getBusApproachPath(route, calls, 2, {
      ...route[4],
      lastStopPosition: 0,
    });

    assert.ok(approach);
    assert.deepEqual(approach[0], route[4]);
    assert.deepEqual(approach.at(-1), route[10]);
    assert.equal(approach.length, 8);

    assert.equal(
      getBusApproachPath(route, calls, 2, {
        ...route[10],
        lastStopPosition: 2,
      }),
      null,
    );
    assert.equal(
      getBusApproachPath(route, calls, 99, {
        ...route[4],
        lastStopPosition: 0,
      }),
      null,
    );

    const elsewhere = route.map((point) => ({
      latitude: point.latitude,
      longitude: point.longitude + 0.2,
    }));
    assert.equal(
      getBusApproachPath(elsewhere, calls, 2, {
        ...route[4],
        lastStopPosition: 0,
      }),
      null,
    );
  });
});
