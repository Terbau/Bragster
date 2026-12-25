import type { Coordinates } from "./bus-utils";

/**
 * The parts of Norway the app is used in. Everything is planned and tracked
 * through Entur the same way in both. What differs is the colours, and who
 * runs the buses.
 */
export type Region = "atb" | "ruter";

/** Entur's codespace of who runs the buses, like in "RUT:Line:81" */
const CODESPACES: Record<Region, string> = { atb: "ATB", ruter: "RUT" };

/** Trøndelag, with AtB, is north of this, and the east, with Ruter, south */
const BORDER_LATITUDE = 62.3;

/**
 * Where stops and addresses are searched for: Trøndelag, and the counties
 * Ruter's area and the trains from it are in
 */
export const SEARCH_COUNTIES = [
  "50", // Trøndelag
  "03", // Oslo
  "32", // Akershus
  "31", // Østfold
  "33", // Buskerud
  "34", // Innlandet
  "39", // Vestfold
]
  .map((id) => `KVE:TopographicPlace:${id}`)
  .join(",");

export const regionAt = (place: Pick<Coordinates, "latitude">): Region =>
  place.latitude > BORDER_LATITUDE ? "atb" : "ruter";

/** The codespace of who runs the buses at a place */
export const codespaceAt = (place: Pick<Coordinates, "latitude">) =>
  CODESPACES[regionAt(place)];

/** Like "RUT" of "RUT:ServiceJourney:3_..." */
export const codespaceOf = (id: string) => id.split(":")[0];

/**
 * The region of a line or a trip, from its id. Null for others than AtB and
 * Ruter, like trains, which run in both.
 */
export function regionOf(id: string | null | undefined): Region | null {
  if (!id) return null;
  const codespace = codespaceOf(id);
  if (codespace === CODESPACES.atb) return "atb";
  if (codespace === CODESPACES.ruter) return "ruter";
  return null;
}
