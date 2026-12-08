import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyCongestionToPattern,
  estimateCorridorCongestion,
  formatCongestionNote,
} from "../bus-congestion";
import { TRONDHEIM } from "../bus-utils";
import type { QuayCall, TripCall } from "../entur";

const base = Date.UTC(2026, 11, 1, 16, 0, 0);
const min = (m: number) => new Date(base + m * 60_000);

function makeTripCall(
  position: number,
  quayId: string,
  name: string,
  aimedMin: number,
  expectedMin = aimedMin,
  overrides: Partial<TripCall> = {},
): TripCall {
  return {
    position,
    quayId,
    name,
    platform: null,
    latitude: TRONDHEIM.latitude + position * 0.002,
    longitude: TRONDHEIM.longitude,
    aimedArrival: min(aimedMin),
    aimedDeparture: min(aimedMin),
    expectedArrival: min(expectedMin),
    expectedDeparture: min(expectedMin),
    actualArrival: null,
    actualDeparture: null,
    realtime: true,
    cancelled: false,
    situations: [],
    ...overrides,
  };
}

function makeQuayCall(
  quayId: string,
  journeyId: string,
  aimedMin: number,
  actualMin: number | null,
  expectedMin = actualMin ?? aimedMin,
): QuayCall {
  return {
    quayId,
    journeyId,
    line: "14",
    aimedArrival: min(aimedMin),
    aimedDeparture: min(aimedMin),
    expectedArrival: min(expectedMin),
    expectedDeparture: min(expectedMin),
    actualArrival: actualMin !== null ? min(actualMin) : null,
    actualDeparture: actualMin !== null ? min(actualMin) : null,
    realtime: true,
    cancelled: false,
  };
}

describe("bus-congestion (bus-lane-aware)", () => {
  it("detects heavy bus congestion on Lerkendal gård -> Berg studentby and favors getting off early", () => {
    const now = base + 15 * 60_000;
    // Our bus (Line 14): currently 3 min late everywhere (Entur constant-delay propagation)
    // Timetable says Lerkendal gård (18m) -> Berg studentby (20m) takes 2 min.
    const calls = [
      makeTripCall(0, "Q:Lerkendal", "Lerkendal", 12, 15, {
        actualArrival: min(15),
        actualDeparture: min(15),
      }),
      makeTripCall(1, "Q:LerkendalGard", "Lerkendal gård", 14, 17),
      makeTripCall(2, "Q:Berg", "Berg studentby", 16, 19),
    ];

    // Two recent probe buses just took 8 min (instead of 2 min!) between Lerkendal gård and Berg studentby
    const quayCalls = new Map<string, QuayCall[]>([
      [
        "Q:LerkendalGard",
        [
          makeQuayCall("Q:LerkendalGard", "ATB:Probe1", 0, 2),
          makeQuayCall("Q:LerkendalGard", "ATB:Probe2", 4, 6),
        ],
      ],
      [
        "Q:Berg",
        [
          makeQuayCall("Q:Berg", "ATB:Probe1", 2, 10), // actual 8m vs aimed 2m -> +6m
          makeQuayCall("Q:Berg", "ATB:Probe2", 6, 14), // actual 8m vs aimed 2m -> +6m
        ],
      ],
    ]);

    const congestion = estimateCorridorCongestion({
      calls,
      fromPosition: 1, // from next stop (Lerkendal gård)
      toPosition: 2, // to Berg studentby
      ownJourneyId: "ATB:My14",
      quayCalls,
      now,
    });

    assert.equal(congestion.severity, "heavy");
    assert.equal(congestion.probeCount, 2);
    assert.equal(congestion.totalExtraMs, 6 * 60_000);
    assert.equal(congestion.extraByPosition[1], 0);
    assert.equal(congestion.extraByPosition[2], 6 * 60_000);
    assert.equal(formatCongestionNote(congestion), "Heavy bus traffic ahead (+6 min)");

    // Compare staying on Line 14 to Berg studentby (+3m walk = 22m) vs getting off at Lerkendal gård (+7m walk = 24m)
    const stayPattern = {
      start: min(15).getTime(),
      end: min(22).getTime(),
      legs: [
        { journeyId: "ATB:My14", toPosition: 2, start: min(15).getTime(), end: min(19).getTime() },
        { journeyId: null, toPosition: null, start: min(19).getTime(), end: min(22).getTime() },
      ],
    };
    const walkOffPattern = {
      start: min(15).getTime(),
      end: min(24).getTime(),
      legs: [
        { journeyId: "ATB:My14", toPosition: 1, start: min(15).getTime(), end: min(17).getTime() },
        { journeyId: null, toPosition: null, start: min(17).getTime(), end: min(24).getTime() },
      ],
    };

    const adjustedStay = applyCongestionToPattern(stayPattern, "ATB:My14", congestion);
    const adjustedWalkOff = applyCongestionToPattern(walkOffPattern, "ATB:My14", congestion);

    // Stay becomes 28m (22m + 6m congestion), while walking off at Lerkendal gård stays 24m -> 4 min faster!
    assert.equal(adjustedStay.end, min(28).getTime());
    assert.equal(adjustedWalkOff.end, min(24).getTime());
    assert.ok(adjustedStay.end - adjustedWalkOff.end === 4 * 60_000);
  });

  it("reports no congestion on roads with dedicated bus lanes where buses cruise at timetable speed", () => {
    const now = base + 15 * 60_000;
    const calls = [
      makeTripCall(0, "Q:A", "Elgeseter", 14, 15),
      makeTripCall(1, "Q:B", "Hesthagen", 16, 17),
    ];
    const quayCalls = new Map<string, QuayCall[]>([
      [
        "Q:A",
        [
          makeQuayCall("Q:A", "ATB:P1", 5, 5),
          makeQuayCall("Q:A", "ATB:P2", 10, 10),
        ],
      ],
      [
        "Q:B",
        [
          makeQuayCall("Q:B", "ATB:P1", 7, 7),
          makeQuayCall("Q:B", "ATB:P2", 12, 12),
        ],
      ],
    ]);

    const congestion = estimateCorridorCongestion({
      calls,
      fromPosition: 0,
      toPosition: 1,
      ownJourneyId: "ATB:Mine",
      quayCalls,
      now,
    });
    assert.equal(congestion.severity, "none");
    assert.equal(congestion.totalExtraMs, 0);
  });

  it("does not double-count delay that Entur already baked into expectedArrival", () => {
    const now = base + 15 * 60_000;
    // Aimed link = 2m, but Entur ALREADY expects 6m (already baked in +4m)
    const calls = [
      makeTripCall(0, "Q:A", "A", 14, 15),
      makeTripCall(1, "Q:B", "B", 16, 21),
    ];
    const quayCalls = new Map<string, QuayCall[]>([
      [
        "Q:A",
        [
          makeQuayCall("Q:A", "ATB:P1", 0, 2),
          makeQuayCall("Q:A", "ATB:P2", 4, 6),
        ],
      ],
      [
        "Q:B",
        [
          makeQuayCall("Q:B", "ATB:P1", 2, 10), // +6m over aimed
          makeQuayCall("Q:B", "ATB:P2", 6, 14), // +6m over aimed
        ],
      ],
    ]);

    const congestion = estimateCorridorCongestion({
      calls,
      fromPosition: 0,
      toPosition: 1,
      ownJourneyId: "ATB:Mine",
      quayCalls,
      now,
    });
    // Only the remaining unaccounted +2m (6m - 4m) is added!
    assert.equal(congestion.totalExtraMs, 2 * 60_000);
    assert.equal(congestion.severity, "moderate");
  });

  it("detects live in-progress jams from a bus currently stuck between two stops", () => {
    const now = base + 15 * 60_000;
    const calls = [
      makeTripCall(0, "Q:A", "Lerkendal gård", 14, 16),
      makeTripCall(1, "Q:B", "Berg studentby", 16, 18),
    ];
    // Probe bus departed Q:A at min 7 (8 min ago!) and still hasn't reached Q:B (aimed 2 min!)
    const quayCalls = new Map<string, QuayCall[]>([
      ["Q:A", [makeQuayCall("Q:A", "ATB:Stuck1", 5, 7), makeQuayCall("Q:A", "ATB:Stuck2", 6, 8)]],
      ["Q:B", [makeQuayCall("Q:B", "ATB:Stuck1", 7, null, 16), makeQuayCall("Q:B", "ATB:Stuck2", 8, null, 17)]],
    ]);

    const congestion = estimateCorridorCongestion({
      calls,
      fromPosition: 0,
      toPosition: 1,
      ownJourneyId: "ATB:Mine",
      quayCalls,
      activeJourneyIds: new Set(["ATB:Stuck1", "ATB:Stuck2"]),
      now,
    });
    assert.equal(congestion.severity, "heavy");
    assert.ok(congestion.totalExtraMs >= 5 * 60_000);
    assert.equal(congestion.segments[0]?.source, "in_progress");
  });
});
