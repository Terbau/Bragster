// AtB's and Ruter's own colours for their lines, for the watch, which has a
// black screen. The phone app has all of them, with where they're from, in
// mobile/src/lib/transport-colors.ts. Keep the two alike.

interface Colors {
  /** Like 0xe60000 */
  background: number;
  foreground: number;
}

const WHITE = 0xffffff;
const BLACK = 0x000000;

const ATB: Record<string, Colors> = {
  city: { background: 0xa9d22d, foreground: BLACK },
  region: { background: 0x0095b2, foreground: BLACK },
  airportExpress: { background: 0x8f9ca3, foreground: BLACK },
  flexible: { background: 0xd97126, foreground: BLACK },
  tram: { background: 0xa9d22d, foreground: BLACK },
  metro: { background: 0xa9d22d, foreground: BLACK },
  water: { background: 0x99d9e5, foreground: BLACK },
  rail: { background: 0xcd98cd, foreground: BLACK },
};

const RUTER: Record<string, Colors> = {
  city: { background: 0xe60000, foreground: WHITE },
  region: { background: 0x75a300, foreground: WHITE },
  airportExpress: { background: 0x757575, foreground: WHITE },
  flexible: { background: 0x757575, foreground: WHITE },
  tram: { background: 0x0b91ef, foreground: WHITE },
  metro: { background: 0xec700c, foreground: WHITE },
  water: { background: 0xf4edff, foreground: 0x682c88 },
  rail: { background: 0xe4ecff, foreground: 0x003087 },
};

const OTHER: Colors = { background: 0x8f9ca3, foreground: BLACK };

/** Trøndelag, with AtB, is north of this, and the east, with Ruter, south */
const BORDER_LATITUDE = 62.3;

export interface TransportLine {
  /** Like "RUT:Line:81" */
  id: string;
  /** Like "bus" */
  transportMode: string;
  /** Like "regionalBus" */
  transportSubmode: string | null;
  presentation: { colour: string | null } | null;
}

const busKind = (line: TransportLine) => {
  // Entur calls most of Ruter's regional buses "localBus", like the city
  // buses. Only the colour tells them apart.
  if (line.id.startsWith("RUT:")) {
    const colour = line.presentation?.colour?.toUpperCase();
    if (colour === "E60000") return "city";
    if (colour === "76A300" || colour === "75A300") return "region";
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
};

/**
 * AtB's or Ruter's colours for theirs, and for others, like trains, the ones
 * of whose area the stop is in
 */
export const transportColors = (
  line: TransportLine,
  latitude: number | null,
): Colors => {
  const isRuter =
    line.id.startsWith("RUT:") ||
    (!line.id.startsWith("ATB:") &&
      latitude !== null &&
      latitude < BORDER_LATITUDE);
  const kind =
    line.transportMode === "bus"
      ? busKind(line)
      : line.transportMode === "coach"
        ? "region"
        : line.transportMode;
  return (isRuter ? RUTER : ATB)[kind] ?? OTHER;
};
