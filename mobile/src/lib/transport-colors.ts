import type { Coordinates } from "./bus-utils";
import { type Region, regionAt, regionOf } from "./regions";

/**
 * The colours AtB's and Ruter's own apps show transport in.
 *
 * AtB's are from its design system (github.com/AtB-AS/design-system,
 * atb-theme): green city buses, teal regional buses, purple trains.
 *
 * Ruter's are from its design tokens (@ruter-as/design-tokens on npm): red
 * city buses, green regional buses, orange metro, blue trams and dark blue
 * trains. Entur has the same ones on Ruter's lines.
 */

export type TransportKind =
  | "city"
  | "region"
  | "airportExpress"
  | "flexible"
  | "tram"
  | "metro"
  | "boat"
  | "train"
  | "scooter"
  | "bike"
  | "walk"
  | "other";

/** How a line is shown: whose colours, and which of them */
export type TransportLook = `${Region}:${TransportKind}`;

export interface TransportColors {
  background: string;
  foreground: string;
}

type Palette = Record<TransportKind, TransportColors>;

const white = (background: string) => ({ background, foreground: "#ffffff" });
const black = (background: string) => ({ background, foreground: "#000000" });

const ATB_LIGHT: Palette = {
  city: white("#608000"),
  region: white("#008099"),
  airportExpress: white("#576b75"),
  flexible: white("#c2570a"),
  // AtB has the tram in the same colour as city buses, and no metro
  tram: white("#608000"),
  metro: white("#608000"),
  boat: white("#00404d"),
  train: white("#943894"),
  scooter: white("#2273c3"),
  bike: white("#c91d39"),
  walk: black("#c2cfd6"),
  other: white("#576b75"),
};

const ATB_DARK: Palette = {
  city: black("#a9d22d"),
  region: black("#0095b2"),
  airportExpress: black("#8f9ca3"),
  flexible: black("#d97126"),
  tram: black("#a9d22d"),
  metro: black("#a9d22d"),
  boat: black("#99d9e5"),
  train: black("#cd98cd"),
  scooter: black("#5c99d6"),
  bike: black("#d7425b"),
  walk: white("#415058"),
  other: black("#8f9ca3"),
};

const RUTER_LIGHT: Palette = {
  city: white("#e60000"),
  region: white("#75a300"),
  airportExpress: white("#757575"),
  flexible: white("#757575"),
  tram: white("#0b91ef"),
  metro: white("#ec700c"),
  boat: white("#682c88"),
  train: white("#003087"),
  // Ruter only has a colour for city bikes
  scooter: white("#005ec5"),
  bike: white("#005ec5"),
  walk: ATB_LIGHT.walk,
  other: white("#757575"),
};

/**
 * Ruter has no dark colours. Most of them are bright enough, and the rest use
 * the light colour Ruter pairs them with, or they'd disappear.
 */
const RUTER_DARK: Palette = {
  ...RUTER_LIGHT,
  boat: { background: "#f4edff", foreground: "#682c88" },
  train: { background: "#e4ecff", foreground: "#003087" },
  scooter: { background: "#e4f1ff", foreground: "#005ec5" },
  bike: { background: "#e4f1ff", foreground: "#005ec5" },
  walk: ATB_DARK.walk,
};

const PALETTES: Record<Region, { light: Palette; dark: Palette }> = {
  atb: { light: ATB_LIGHT, dark: ATB_DARK },
  ruter: { light: RUTER_LIGHT, dark: RUTER_DARK },
};

/** Entur's colours of Ruter's lines, without the # */
const RUTER_CITY = "E60000";
const RUTER_REGION = ["76A300", "75A300"];

/** What's known about a line, from Entur */
export interface LineInfo {
  /** Like "RUT:Line:81" */
  id?: string | null;
  /** Like "bus" */
  transportMode?: string | null;
  /** Like "regionalBus" */
  transportSubmode?: string | null;
  presentation?: { colour?: string | null } | null;
}

function busKind(line: LineInfo): TransportKind {
  // Most of Ruter's regional buses are "localBus" like the city buses, and
  // some city buses are "expressBus". Only the colour tells them apart.
  const colour = line.presentation?.colour?.toUpperCase();
  if (regionOf(line.id) === "ruter" && colour) {
    if (colour === RUTER_CITY) return "city";
    if (RUTER_REGION.includes(colour)) return "region";
  }
  switch (line.transportSubmode) {
    case "regionalBus":
    case "expressBus":
      return "region";
    case "airportLinkBus":
      return "airportExpress";
    case "demandAndResponseBus":
      return "flexible";
    default:
      return "city";
  }
}

/** A line without a mode is taken as a bus */
export function transportKind(line: LineInfo): TransportKind {
  switch (line.transportMode) {
    case "foot":
      return "walk";
    case "bicycle":
      return "bike";
    case "scooter":
      return "scooter";
    case "rail":
      return "train";
    case "water":
      return "boat";
    case "coach":
      return "region";
    case "tram":
      return "tram";
    case "metro":
      return "metro";
    case "bus":
    case undefined:
    case null:
      return busKind(line);
    default:
      return "other";
  }
}

/**
 * How to show a line: like AtB or Ruter for theirs, and otherwise, like for
 * trains, like the one of them whose area it's in
 */
export function lookOf(
  line: LineInfo,
  place?: Pick<Coordinates, "latitude"> | null,
): TransportLook {
  const region = regionOf(line.id) ?? (place ? regionAt(place) : "atb");
  return `${region}:${transportKind(line)}`;
}

export function lookColors(look: TransportLook, isDark: boolean) {
  const [region, kind] = look.split(":") as [Region, TransportKind];
  return PALETTES[region][isDark ? "dark" : "light"][kind];
}

interface ColoredLeg {
  mode: string;
  submode?: string | null;
  rented: boolean;
  journeyId: string | null;
  lineRef?: string | null;
  look?: TransportLook | null;
  from: Pick<Coordinates, "latitude">;
}

/** How to show a part of a route, see `TripLeg` */
export function legLook(leg: ColoredLeg): TransportLook {
  if (leg.look) return leg.look;
  if (leg.rented) {
    return `${regionAt(leg.from)}:${leg.mode === "bicycle" ? "bike" : "scooter"}`;
  }
  if (leg.journeyId === null) return `${regionAt(leg.from)}:walk`;
  // Routes saved before looks were added
  return lookOf(
    {
      id: leg.lineRef ?? leg.journeyId,
      transportMode: leg.mode,
      transportSubmode: leg.submode,
    },
    leg.from,
  );
}

export const legColors = (leg: ColoredLeg, isDark: boolean) =>
  lookColors(legLook(leg), isDark);

/**
 * The colours of a part of a route on the map. The map is dark in dark mode
 * too, but AtB's own colours are strong enough to be seen on it.
 */
export function legMapColors(leg: ColoredLeg, isDark: boolean) {
  const look = legLook(leg);
  return lookColors(look, isDark && look.startsWith("ruter:"));
}
