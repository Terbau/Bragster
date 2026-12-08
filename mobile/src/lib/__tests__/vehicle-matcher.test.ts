import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TRONDHEIM } from "../bus-utils";
import type { ActiveVehicle } from "../entur";
import {
  analyzeMotion,
  createVehicleTracker,
  isFreshAccurateLocation,
  listNearbyVehicles,
  projectPoint,
  pushTrackPoint,
  shouldSwitchRidingBus,
  type TrackPoint,
  updateVehicleTracker,
} from "../vehicle-matcher";

const base = Date.UTC(2026, 11, 1, 16, 0, 0);

function makeVehicle(
  journeyId: string,
  lat: number,
  lon: number,
  now: number,
  overrides: Partial<ActiveVehicle> = {},
): ActiveVehicle {
  return {
    journeyId,
    date: "2026-12-01",
    line: "14",
    lastStopPosition: 5,
    atStop: false,
    progressToNext: 0.5,
    latitude: lat,
    longitude: lon,
    bearing: 0, // due north
    delaySeconds: 0,
    updatedAt: new Date(now),
    ...overrides,
  };
}

describe("vehicle-matcher", () => {
  it("rejects stale GPS fixes even when accuracy looks good", () => {
    const fresh: TrackPoint = {
      latitude: TRONDHEIM.latitude,
      longitude: TRONDHEIM.longitude,
      accuracy: 10,
      timestamp: base - 5_000,
    };
    const stale: TrackPoint = {
      latitude: TRONDHEIM.latitude,
      longitude: TRONDHEIM.longitude,
      accuracy: 8,
      timestamp: base - 35_000,
    };
    assert.equal(isFreshAccurateLocation(fresh, base), true);
    assert.equal(isFreshAccurateLocation(stale, base), false);
  });

  it("distinguishes walking pace from bus transit speed", () => {
    // Walking north at ~1.3 m/s over 16s (~21 m)
    let walkTrack: TrackPoint[] = [];
    for (let s = 0; s <= 16; s += 4) {
      const pt = projectPoint(TRONDHEIM, 0, s * 1.3);
      walkTrack = pushTrackPoint(
        walkTrack,
        { ...pt, accuracy: 10, speed: 1.3, course: 0, timestamp: base + s * 1000 },
        base + s * 1000,
      );
    }
    const walkMotion = analyzeMotion(walkTrack, base + 16_000);
    assert.equal(walkMotion.isTransitSpeed, false);

    // Riding north on a bus at ~10 m/s over 16s (~160 m)
    let busTrack: TrackPoint[] = [];
    for (let s = 0; s <= 16; s += 4) {
      const pt = projectPoint(TRONDHEIM, 0, s * 10);
      busTrack = pushTrackPoint(
        busTrack,
        { ...pt, accuracy: 12, speed: 10, course: 0, timestamp: base + s * 1000 },
        base + s * 1000,
      );
    }
    const busMotion = analyzeMotion(busTrack, base + 16_000);
    assert.equal(busMotion.isTransitSpeed, true);
    assert.ok(busMotion.heading !== null && (busMotion.heading < 5 || busMotion.heading > 355));
  });

  it("ignores a closer opposite-direction bus and matches the co-moving bus", () => {
    const tracker = createVehicleTracker();
    let track: TrackPoint[] = [];

    for (let i = 0; i < 4; i++) {
      const t = base + i * 4_000;
      const userPos = projectPoint(TRONDHEIM, 0, i * 40); // moving north at 10 m/s
      track = pushTrackPoint(
        track,
        { ...userPos, accuracy: 10, speed: 10, course: 0, timestamp: t },
        t,
      );
      // Opposite-direction bus (bearing 180) is only 15 m away!
      const oppositeBusPos = projectPoint(userPos, 90, 15);
      const oppositeBus = makeVehicle("ATB:Opp", oppositeBusPos.latitude, oppositeBusPos.longitude, t, {
        bearing: 180,
        line: "3",
      });
      // Our actual bus (bearing 0) is 40 m behind due to SIRI-VM lag, and has date: null
      const ourBusPos = projectPoint(userPos, 180, 40);
      const ourBus = makeVehicle("ATB:Mine", ourBusPos.latitude, ourBusPos.longitude, t - 4_000, {
        bearing: 0,
        line: "20",
        date: null,
      });

      const result = updateVehicleTracker(tracker, [oppositeBus, ourBus], track, t, {
        plannedJourneyId: "ATB:Planned",
        fallbackDate: "2026-12-01",
      });

      if (i >= 2) {
        assert.equal(result.best?.journeyId, "ATB:Mine");
        assert.equal(result.best?.date, "2026-12-01");
        assert.ok(!result.candidates.some((c) => c.journeyId === "ATB:Opp"));
      }
    }
  });

  it("self-corrects via shouldSwitchRidingBus when falsely locked onto the wrong bus", () => {
    const tracker = createVehicleTracker();
    let track: TrackPoint[] = [];

    let lastResult = null;
    for (let i = 0; i < 5; i++) {
      const t = base + i * 4_000;
      // User is actually riding Bus 20 going east (bearing 90) at 10 m/s
      const userPos = projectPoint(TRONDHEIM, 90, i * 40);
      track = pushTrackPoint(
        track,
        { ...userPos, accuracy: 10, speed: 10, course: 90, timestamp: t },
        t,
      );
      // App wrongly thinks we're on Bus 3, which turned north and is diverging
      const wrongBusPos = projectPoint(TRONDHEIM, 0, i * 50 + 120);
      const wrongBus = makeVehicle("ATB:3", wrongBusPos.latitude, wrongBusPos.longitude, t, {
        bearing: 0,
        line: "3",
      });
      const actualBusPos = projectPoint(userPos, 270, 25);
      const actualBus = makeVehicle("ATB:20", actualBusPos.latitude, actualBusPos.longitude, t - 2_000, {
        bearing: 90,
        line: "20",
      });

      lastResult = updateVehicleTracker(tracker, [wrongBus, actualBus], track, t, {
        plannedJourneyId: "ATB:3",
        currentRidingJourneyId: "ATB:3",
        fallbackDate: "2026-12-01",
      });
    }

    assert.ok(lastResult);
    const switchTo = shouldSwitchRidingBus(lastResult, "ATB:3");
    assert.equal(switchTo?.journeyId, "ATB:20");
  });

  it("does not jitter-switch between two buses driving in convoy", () => {
    const tracker = createVehicleTracker();
    let track: TrackPoint[] = [];

    let lastResult = null;
    for (let i = 0; i < 5; i++) {
      const t = base + i * 4_000;
      const userPos = projectPoint(TRONDHEIM, 0, i * 40);
      track = pushTrackPoint(
        track,
        { ...userPos, accuracy: 10, speed: 10, course: 0, timestamp: t },
        t,
      );
      // Current bus is 35 m away, convoy bus right behind is 15 m away (within 20 m diff)
      const currentPos = projectPoint(userPos, 0, 35);
      const convoyPos = projectPoint(userPos, 180, 15);
      const currentBus = makeVehicle("ATB:3", currentPos.latitude, currentPos.longitude, t, {
        bearing: 0,
      });
      const convoyBus = makeVehicle("ATB:20", convoyPos.latitude, convoyPos.longitude, t, {
        bearing: 0,
      });

      lastResult = updateVehicleTracker(tracker, [currentBus, convoyBus], track, t, {
        plannedJourneyId: "ATB:3",
        currentRidingJourneyId: "ATB:3",
        fallbackDate: "2026-12-01",
      });
    }

    assert.ok(lastResult);
    // Convoy bus is only 20m closer than current bus -> don't jitter-switch
    assert.equal(shouldSwitchRidingBus(lastResult, "ATB:3"), null);
  });

  it("ranks nearby buses for manual picker with heading preference", () => {
    const nearby = listNearbyVehicles(
      [
        makeVehicle("ATB:Opp", projectPoint(TRONDHEIM, 0, 60).latitude, projectPoint(TRONDHEIM, 0, 60).longitude, base, { bearing: 180, line: "3" }),
        makeVehicle("ATB:Same", projectPoint(TRONDHEIM, 0, 90).latitude, projectPoint(TRONDHEIM, 0, 90).longitude, base, { bearing: 5, line: "14" }),
        makeVehicle("ATB:Far", projectPoint(TRONDHEIM, 0, 1500).latitude, projectPoint(TRONDHEIM, 0, 1500).longitude, base, { bearing: 0, line: "22" }),
      ],
      TRONDHEIM,
      base,
      { userHeading: 0, maxDistanceM: 600 },
    );
    assert.equal(nearby.length, 2);
    assert.equal(nearby[0].vehicle.journeyId, "ATB:Same");
  });
});
