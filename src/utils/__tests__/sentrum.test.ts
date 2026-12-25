import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sentrumDirection } from "../sentrum";

const at = (latitude: number, longitude: number) => ({ latitude, longitude });
const hallset = at(63.394, 10.368);
const studentersamfundet = at(63.4226, 10.3949);
const prinsensGate = at(63.431, 10.392);
const olavTryggvasonsGate = at(63.4333, 10.3999);
const trondheimS = at(63.4363, 10.3991);
const lohove = at(63.4056, 10.4557);

describe("sentrumDirection", () => {
  const route = [
    hallset,
    studentersamfundet,
    prinsensGate,
    olavTryggvasonsGate,
    trondheimS,
    lohove,
  ];

  it("follows the route through the centre", () => {
    assert.deepEqual(
      route.map((_, position) => sentrumDirection(route, position)),
      ["to", "to", null, null, "from", "from"],
    );
    const back = [...route].reverse();
    assert.equal(sentrumDirection(back, 0), "to");
    assert.equal(sentrumDirection(back, 4), "from");
  });

  it("says nothing about lines that don't go there", () => {
    assert.equal(sentrumDirection([hallset, lohove], 0), null);
    assert.equal(sentrumDirection([hallset, trondheimS], 0), null);
  });

  it("says nothing far away from Trondheim, or without a route", () => {
    const stjordal = at(63.469, 10.92);
    assert.equal(sentrumDirection([stjordal, prinsensGate], 0), null);
    const oslo = [at(59.911, 10.75), at(59.913, 10.738)];
    assert.equal(sentrumDirection(oslo, 0), null);
    assert.equal(sentrumDirection([], 3), null);
    const unknown = { latitude: null, longitude: null };
    assert.equal(sentrumDirection([unknown, prinsensGate], 0), null);
    assert.equal(sentrumDirection([hallset, unknown, prinsensGate], 0), "to");
  });
});
