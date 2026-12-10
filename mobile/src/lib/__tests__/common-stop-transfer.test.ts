import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findCompetingOnwardBuses,
  findTransferPairs,
  optimizeTransferInPattern,
} from "../common-stop-transfer";
import type { TripCall } from "../entur";
import { getStep } from "../journey-logic";
import type { TripLeg, TripPattern } from "../trip-planner";

const base = Date.UTC(2026, 11, 8, 13, 0, 0);
const atMin = (m: number) => base + m * 60_000;

const OLAV = { name: "Olav Tryggvasons gate", latitude: 63.4331, longitude: 10.3988 };
const PRINSENS_73 = { name: "Prinsens gate", latitude: 63.4307, longitude: 10.3921, quayId: "NSR:Quay:Prinsens73", platform: "P2" };
const PRINSENS_P1 = { name: "Prinsens gate", latitude: 63.4305, longitude: 10.3917, quayId: "NSR:Quay:PrinsensP1", platform: "P1" };
const KONGENS_K2 = { name: "Kongens gate", latitude: 63.4304, longitude: 10.3931, quayId: "NSR:Quay:KongensK2", platform: "K2" };
const NIDAROSDOMEN = { name: "Nidarosdomen", latitude: 63.4274, longitude: 10.3927, quayId: "NSR:Quay:Nidarosdomen", platform: null };
const GLOSHAUGEN = { name: "Høgskoleringen", latitude: 63.4194, longitude: 10.4021, quayId: "NSR:Quay:Glos", platform: null };

function makeCall(
  position: number,
  place: { name: string; latitude: number; longitude: number; quayId: string; platform: string | null },
  minute: number,
): TripCall {
  const t = new Date(atMin(minute));
  return {
    position,
    quayId: place.quayId,
    name: place.name,
    platform: place.platform,
    latitude: place.latitude,
    longitude: place.longitude,
    aimedArrival: t,
    aimedDeparture: t,
    expectedArrival: t,
    expectedDeparture: t,
    actualArrival: null,
    actualDeparture: null,
    realtime: true,
    cancelled: false,
    situations: [],
  };
}

function makeBusLeg(overrides: Partial<TripLeg> & Pick<TripLeg, "line" | "journeyId" | "from" | "to" | "start" | "end" | "fromPosition" | "toPosition">): TripLeg {
  return {
    mode: "bus",
    rented: false,
    network: null,
    realtime: true,
    distance: 1000,
    headsign: overrides.to.name,
    date: "2026-12-08",
    geometry: "_p~iF~ps|U_ulLnnqC",
    stops: [],
    aimedStart: overrides.start,
    aimedEnd: overrides.end,
    ...overrides,
  };
}

function makeWalkLeg(from: TripLeg["from"], to: TripLeg["to"], start: number, end: number, distance: number): TripLeg {
  return {
    mode: "foot",
    rented: false,
    network: null,
    from,
    to,
    start,
    end,
    realtime: false,
    distance,
    line: null,
    headsign: null,
    journeyId: null,
    date: null,
    fromPosition: null,
    toPosition: null,
    geometry: null,
    stops: [],
  };
}

describe("common-stop transfer optimization", () => {
  it("moves 73 -> 22 transfer from Prinsens gate to Nidarosdomen when line 3 leaves Kongens gate 3 min later and shares Nidarosdomen", () => {
    const leg73 = makeBusLeg({
      line: "73",
      journeyId: "ATB:73",
      from: { ...OLAV, quayId: "NSR:Quay:Olav", platform: "1" },
      to: PRINSENS_73,
      start: atMin(0),
      end: atMin(2),
      fromPosition: 0,
      toPosition: 1,
    });
    const walkIntersection = makeWalkLeg(PRINSENS_73, PRINSENS_P1, atMin(2), atMin(3), 45);
    const leg22 = makeBusLeg({
      line: "22",
      journeyId: "ATB:22",
      from: PRINSENS_P1,
      to: GLOSHAUGEN,
      start: atMin(5),
      end: atMin(15),
      fromPosition: 0,
      toPosition: 2,
    });
    const pattern22: TripPattern = {
      start: atMin(0),
      end: atMin(15),
      legs: [leg73, walkIntersection, leg22],
    };

    // Competing line 3 from Kongens gate K2 (across intersection), leaving 3 min later
    const leg3 = makeBusLeg({
      line: "3",
      journeyId: "ATB:3",
      from: KONGENS_K2,
      to: GLOSHAUGEN,
      start: atMin(8),
      end: atMin(16),
      fromPosition: 0,
      toPosition: 2,
    });
    const pattern3: TripPattern = {
      start: atMin(0),
      end: atMin(16),
      legs: [leg73, makeWalkLeg(PRINSENS_73, KONGENS_K2, atMin(2), atMin(4), 95), leg3],
    };

    const callsByJourney = new Map<string, TripCall[]>([
      [
        "ATB:73",
        [
          makeCall(0, { ...OLAV, quayId: "NSR:Quay:Olav", platform: "1" }, 0),
          makeCall(1, PRINSENS_73, 2),
          makeCall(2, NIDAROSDOMEN, 4),
          makeCall(3, { name: "Studentersamfundet", latitude: 63.4225, longitude: 10.395, quayId: "NSR:Quay:Samf", platform: null }, 6),
        ],
      ],
      [
        "ATB:22",
        [
          makeCall(0, PRINSENS_P1, 5),
          makeCall(1, NIDAROSDOMEN, 7),
          makeCall(2, GLOSHAUGEN, 15),
        ],
      ],
      [
        "ATB:3",
        [
          makeCall(0, KONGENS_K2, 8),
          makeCall(1, NIDAROSDOMEN, 10),
          makeCall(2, GLOSHAUGEN, 16),
        ],
      ],
    ]);

    const pairs = findTransferPairs(pattern22);
    assert.equal(pairs.length, 1);
    const competing = findCompetingOnwardBuses(pattern22, leg73, leg22, [pattern22, pattern3]);
    assert.equal(competing.length, 1);
    assert.equal(competing[0].leg.line, "3");

    const optimized = optimizeTransferInPattern({
      pattern: pattern22,
      firstIndex: pairs[0].firstIndex,
      secondIndex: pairs[0].secondIndex,
      walkMetres: pairs[0].walkMetres,
      competing,
      callsByJourney,
    });

    // Intermediate intersection walk removed; transfer now at Nidarosdomen!
    assert.equal(optimized.legs.length, 2);
    assert.equal(optimized.legs[0].to.name, "Nidarosdomen");
    assert.equal(optimized.legs[0].to.quayId, NIDAROSDOMEN.quayId);
    assert.equal(optimized.legs[0].toPosition, 2);
    assert.equal(optimized.legs[0].geometry, null);

    assert.equal(optimized.legs[1].from.name, "Nidarosdomen");
    assert.equal(optimized.legs[1].from.quayId, NIDAROSDOMEN.quayId);
    assert.equal(optimized.legs[1].fromPosition, 1);
    assert.equal(optimized.legs[1].start, atMin(7));
    assert.deepEqual(optimized.legs[1].backupLines, ["3"]);
    assert.equal(optimized.end, atMin(15));

    // Wait step surfaces the shared backup line
    const waitStep = getStep({
      destination: "Gløshaugen",
      plan: optimized,
      legIndex: 1,
      isRiding: false,
      location: NIDAROSDOMEN,
      staying: null,
      bus: null,
      hasArrived: false,
      problem: null,
      now: atMin(4),
    });
    assert.match(waitStep.detail ?? "", /Also line 3 here/);
  });

  it("does not move transfer downstream when legA arrives too late for legB at the downstream stop", () => {
    const leg73 = makeBusLeg({
      line: "73",
      journeyId: "ATB:73",
      from: { ...OLAV, quayId: "NSR:Quay:Olav", platform: "1" },
      to: PRINSENS_73,
      start: atMin(0),
      end: atMin(2),
      fromPosition: 0,
      toPosition: 1,
    });
    const leg22 = makeBusLeg({
      line: "22",
      journeyId: "ATB:22",
      from: PRINSENS_P1,
      to: GLOSHAUGEN,
      start: atMin(5),
      end: atMin(15),
      fromPosition: 0,
      toPosition: 2,
    });
    const pattern22: TripPattern = {
      start: atMin(0),
      end: atMin(15),
      legs: [leg73, makeWalkLeg(PRINSENS_73, PRINSENS_P1, atMin(2), atMin(3), 45), leg22],
    };

    // Suppose 73 is slow and arrives at Nidarosdomen at min 8, AFTER 22 leaves at min 7!
    const callsByJourney = new Map<string, TripCall[]>([
      [
        "ATB:73",
        [
          makeCall(0, { ...OLAV, quayId: "NSR:Quay:Olav", platform: "1" }, 0),
          makeCall(1, PRINSENS_73, 2),
          makeCall(2, NIDAROSDOMEN, 8),
        ],
      ],
      [
        "ATB:22",
        [
          makeCall(0, PRINSENS_P1, 5),
          makeCall(1, NIDAROSDOMEN, 7),
          makeCall(2, GLOSHAUGEN, 15),
        ],
      ],
    ]);

    const pairs = findTransferPairs(pattern22);
    const optimized = optimizeTransferInPattern({
      pattern: pattern22,
      firstIndex: pairs[0].firstIndex,
      secondIndex: pairs[0].secondIndex,
      walkMetres: pairs[0].walkMetres,
      competing: [],
      callsByJourney,
    });

    // Must keep original transfer at Prinsens gate rather than missing line 22
    assert.equal(optimized.legs.length, 3);
    assert.equal(optimized.legs[0].to.name, "Prinsens gate");
  });

  it("moves a split-platform walk transfer 1 stop downstream to a same-quay transfer even without a competing bus", () => {
    const legA = makeBusLeg({
      line: "73",
      journeyId: "ATB:73",
      from: { ...OLAV, quayId: "NSR:Quay:Olav", platform: "1" },
      to: PRINSENS_73,
      start: atMin(0),
      end: atMin(2),
      fromPosition: 0,
      toPosition: 1,
    });
    const legB = makeBusLeg({
      line: "22",
      journeyId: "ATB:22",
      from: PRINSENS_P1,
      to: GLOSHAUGEN,
      start: atMin(5),
      end: atMin(15),
      fromPosition: 0,
      toPosition: 2,
    });
    const pattern: TripPattern = {
      start: atMin(0),
      end: atMin(15),
      legs: [legA, makeWalkLeg(PRINSENS_73, PRINSENS_P1, atMin(2), atMin(3), 55), legB],
    };
    const callsByJourney = new Map<string, TripCall[]>([
      ["ATB:73", [makeCall(0, { ...OLAV, quayId: "NSR:Quay:Olav", platform: "1" }, 0), makeCall(1, PRINSENS_73, 2), makeCall(2, NIDAROSDOMEN, 4)]],
      ["ATB:22", [makeCall(0, PRINSENS_P1, 5), makeCall(1, NIDAROSDOMEN, 7), makeCall(2, GLOSHAUGEN, 15)]],
    ]);

    const pairs = findTransferPairs(pattern);
    const optimized = optimizeTransferInPattern({
      pattern,
      firstIndex: pairs[0].firstIndex,
      secondIndex: pairs[0].secondIndex,
      walkMetres: pairs[0].walkMetres,
      competing: [],
      callsByJourney,
    });

    assert.equal(optimized.legs.length, 2);
    assert.equal(optimized.legs[0].to.quayId, NIDAROSDOMEN.quayId);
    assert.equal(optimized.legs[1].from.quayId, NIDAROSDOMEN.quayId);
  });

  it("ignores competing buses outside the timeframe window", () => {
    const leg73 = makeBusLeg({
      line: "73",
      journeyId: "ATB:73",
      from: { ...OLAV, quayId: "NSR:Quay:Olav", platform: "1" },
      to: PRINSENS_73,
      start: atMin(0),
      end: atMin(2),
      fromPosition: 0,
      toPosition: 1,
    });
    const leg22 = makeBusLeg({
      line: "22",
      journeyId: "ATB:22",
      from: PRINSENS_P1,
      to: GLOSHAUGEN,
      start: atMin(5),
      end: atMin(15),
      fromPosition: 0,
      toPosition: 2,
    });
    const pattern22: TripPattern = { start: atMin(0), end: atMin(15), legs: [leg73, leg22] };
    // Line 3 leaving 12 min later (> 7 min window)
    const lateLeg3 = makeBusLeg({
      line: "3",
      journeyId: "ATB:3",
      from: KONGENS_K2,
      to: GLOSHAUGEN,
      start: atMin(17),
      end: atMin(25),
      fromPosition: 0,
      toPosition: 2,
    });
    const competing = findCompetingOnwardBuses(pattern22, leg73, leg22, [
      { start: atMin(0), end: atMin(25), legs: [leg73, lateLeg3] },
    ]);
    assert.equal(competing.length, 0);
  });
});
