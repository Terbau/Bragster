import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { transportColors as watchColors } from "../../../../src/utils/transportColors";
import { regionAt, regionOf } from "../regions";
import { legLook, lookColors, lookOf } from "../transport-colors";

const OSLO = { latitude: 59.91 };
const TRONDHEIM = { latitude: 63.43 };

const line = (
  id: string,
  transportMode: string,
  transportSubmode: string | null = null,
  colour: string | null = null,
) => ({ id, transportMode, transportSubmode, presentation: { colour } });

describe("lookOf", () => {
  it("tells Ruter's city and regional buses apart by their colour", () => {
    // All of these are how Entur really has them
    const look = (submode: string, colour: string) =>
      lookOf(line("RUT:Line:1", "bus", submode, colour), OSLO);
    assert.equal(look("localBus", "E60000"), "ruter:city");
    assert.equal(look("localBus", "76A300"), "ruter:region");
    assert.equal(look("expressBus", "E60000"), "ruter:city");
    assert.equal(look("nightBus", "76A300"), "ruter:region");
  });

  it("keeps AtB's lines in AtB's colours", () => {
    assert.equal(lookOf(line("ATB:Line:2_3", "bus", "localBus")), "atb:city");
    assert.equal(
      lookOf(line("ATB:Line:2_340", "bus", "regionalBus")),
      "atb:region",
    );
    assert.equal(lookOf(line("ATB:Line:9", "tram")), "atb:tram");
  });

  it("colours trains like the area they're in, not like their operator", () => {
    const train = line("VYG:Line:R70", "rail", "unknown", "DF2027");
    assert.equal(lookOf(train, OSLO), "ruter:train");
    assert.equal(lookOf(train, TRONDHEIM), "atb:train");
    assert.equal(lookColors("ruter:train", false).background, "#003087");
    assert.equal(lookColors("atb:train", false).background, "#943894");
  });

  it("knows the regions", () => {
    assert.equal(regionOf("RUT:ServiceJourney:abc"), "ruter");
    assert.equal(regionOf("VYG:Line:L1"), null);
    assert.equal(regionAt({ latitude: 62.57 }), "atb"); // Røros
    assert.equal(regionAt({ latitude: 61.12 }), "ruter"); // Lillehammer
  });
});

describe("legLook", () => {
  const leg = { mode: "bus", rented: false, from: TRONDHEIM };
  it("works for routes saved before there were looks", () => {
    const saved = { ...leg, journeyId: "ATB:ServiceJourney:1", submode: "regionalBus" };
    assert.equal(legLook(saved), "atb:region");
  });
  it("knows walks and rentals", () => {
    assert.equal(legLook({ ...leg, mode: "foot", journeyId: null }), "atb:walk");
    assert.equal(
      legLook({ mode: "scooter", rented: true, journeyId: null, from: OSLO }),
      "ruter:scooter",
    );
  });
});

describe("the watch's colours", () => {
  it("are the same as the phone's in dark mode", () => {
    const lines = [
      line("RUT:Line:81", "bus", "localBus", "E60000"),
      line("RUT:Line:500", "bus", "localBus", "76A300"),
      line("RUT:Line:1", "metro", "metro", "EC700C"),
      line("RUT:Line:12", "tram", "localTram", "0B91EF"),
      line("RUT:Line:B1", "water", "localPassengerFerry", "682C88"),
      line("ATB:Line:2_3", "bus", "localBus"),
      line("ATB:Line:2_340", "bus", "regionalBus"),
      line("ATB:Line:9", "tram", "localTram"),
      line("VYG:Line:L1", "rail", "unknown", "8DC63F"),
      line("NBU:Line:1", "bus", "airportLinkBus"),
    ];
    const hex = (value: number) => `#${value.toString(16).padStart(6, "0")}`;
    for (const place of [OSLO, TRONDHEIM]) {
      for (const each of lines) {
        const phone = lookColors(lookOf(each, place), true);
        const watch = watchColors(each, place.latitude);
        assert.equal(hex(watch.background), phone.background, each.id);
        assert.equal(hex(watch.foreground), phone.foreground, each.id);
      }
    }
  });
});
