import { type RoutePlace, sentrumDirection } from "@/utils/sentrum";
import { type TransportLine, transportColors } from "@/utils/transportColors";

/**
 * Stops and their next departures, from Entur, cut down to what fits on a
 * watch. The phone app asks Entur itself, see mobile/src/lib/entur.ts.
 */

const JOURNEY_PLANNER_URL = "https://api.entur.io/journey-planner/v3/graphql";
const TIMEOUT_MS = 8_000;
export const MAX_WATCH_DEPARTURES = 8;
/** How many stops nearby are listed, and how far away they can be */
const MAX_NEARBY = 8;
const NEARBY_METRES = 1500;

const QUERY = `
query WatchDepartures($ids: [String]!, $count: Int!) {
  stopPlaces(ids: $ids) {
    id
    name
    latitude
    longitude
    quays { id }
    estimatedCalls(
      numberOfDepartures: $count
      # Long enough to show the first bus in the morning
      timeRange: 43200
      arrivalDeparture: departures
    ) {
      realtime
      cancellation
      expectedDepartureTime
      stopPositionInPattern
      destinationDisplay { frontText }
      quay { publicCode }
      serviceJourney {
        journeyPattern { quays { latitude longitude } }
        line {
          id
          publicCode
          transportMode
          transportSubmode
          presentation { colour }
        }
      }
    }
  }
}`;

const NEARBY_QUERY = `
query WatchNearby($lat: Float!, $lon: Float!, $metres: Float!, $count: Int!) {
  nearest(
    latitude: $lat
    longitude: $lon
    maximumDistance: $metres
    maximumResults: $count
    filterByPlaceTypes: [stopPlace]
    filterByInUse: true
  ) {
    edges {
      node {
        place {
          ... on StopPlace { id name latitude longitude }
        }
      }
    }
  }
}`;

interface StopPlace {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  quays: { id: string }[] | null;
  estimatedCalls: {
    realtime: boolean;
    cancellation: boolean;
    expectedDepartureTime: string;
    /** Which of the quays in its pattern this is */
    stopPositionInPattern: number;
    destinationDisplay: { frontText: string | null } | null;
    quay: { publicCode: string | null } | null;
    serviceJourney: {
      journeyPattern: { quays: RoutePlace[] } | null;
      line: TransportLine & { publicCode: string | null };
    };
  }[];
}

export interface WatchStop {
  /** Like "NSR:StopPlace:41613" */
  id: string;
  name: string;
  /** Null when Entur doesn't know. The watch puts the nearest stop first. */
  lat: number | null;
  lon: number | null;
  departures: {
    line: string;
    to: string;
    /** In seconds since 1970, as the watch's numbers are 32 bits */
    at: number;
    /** Whether the time is from the bus itself, not only the timetable */
    live: boolean;
    /** Like "P1", if the stop has more than one platform */
    platform: string | null;
    /** Whether it's on its way to or from the centre of Trondheim */
    sentrum: "to" | "from" | null;
    /** The line's colours, like 0xe60000 */
    bg: number;
    fg: number;
  }[];
}

interface WantedStop {
  stopId: string;
  /** Entur's name for it when it's left out */
  name?: string;
}

export const toWatchStops = (
  wanted: WantedStop[],
  stopPlaces: (StopPlace | null)[],
): WatchStop[] =>
  wanted.map(({ stopId, name }) => {
    const stop = stopPlaces.find((place) => place?.id === stopId);
    const hasPlatforms = (stop?.quays?.length ?? 0) > 1;
    return {
      id: stopId,
      name: name ?? stop?.name ?? "",
      lat: stop?.latitude ?? null,
      lon: stop?.longitude ?? null,
      departures: (stop?.estimatedCalls ?? [])
        .filter((call) => !call.cancellation)
        .map((call) => {
          const { line } = call.serviceJourney;
          const colors = transportColors(line, stop?.latitude ?? null);
          return {
            line: line.publicCode ?? "?",
            // "Lohove via sentrum" is too long for a watch
            to: (call.destinationDisplay?.frontText ?? "")
              .split(" via ")[0]
              .trim(),
            at: Math.floor(Date.parse(call.expectedDepartureTime) / 1000),
            live: call.realtime,
            platform: hasPlatforms ? call.quay?.publicCode || null : null,
            sentrum: sentrumDirection(
              call.serviceJourney.journeyPattern?.quays ?? [],
              call.stopPositionInPattern,
            ),
            bg: colors.background,
            fg: colors.foreground,
          };
        }),
    };
  });

const askEntur = async <T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<T> => {
  const response = await fetch(JOURNEY_PLANNER_URL, {
    method: "POST",
    // Entur asks every client to say who it is, the same as the phone app does
    headers: {
      "ET-Client-Name": "bragster-mobile",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as {
    data?: T | null;
  } | null;
  if (!response.ok || !body?.data) {
    throw new Error(`Entur didn't answer (${response.status})`);
  }
  return body.data;
};

export const fetchWatchStops = async (
  wanted: WantedStop[],
  count = MAX_WATCH_DEPARTURES,
): Promise<WatchStop[]> => {
  if (wanted.length === 0) return [];
  const { stopPlaces } = await askEntur<{ stopPlaces: (StopPlace | null)[] }>(
    QUERY,
    { ids: wanted.map((stop) => stop.stopId), count },
  );
  return toWatchStops(wanted, stopPlaces);
};

export interface WatchNearbyStop {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

/**
 * The stops around a place, the nearest first, without the ones in `except`.
 * Only where they are: the departures are fetched for the ones looked at.
 */
export const fetchWatchNearby = async (
  place: { lat: number; lon: number },
  except: string[],
): Promise<WatchNearbyStop[]> => {
  const { nearest } = await askEntur<{
    nearest: {
      edges: {
        node: {
          place: {
            id?: string;
            name?: string;
            latitude?: number | null;
            longitude?: number | null;
          } | null;
        };
      }[];
    } | null;
  }>(NEARBY_QUERY, {
    ...place,
    metres: NEARBY_METRES,
    // The ones left out may well be the nearest
    count: MAX_NEARBY + except.length,
  });
  const stops: WatchNearbyStop[] = [];
  for (const { node } of nearest?.edges ?? []) {
    const { id, name, latitude, longitude } = node.place ?? {};
    if (!id || !name || latitude == null || longitude == null) continue;
    if (except.includes(id) || stops.some((stop) => stop.id === id)) continue;
    stops.push({ id, name, lat: latitude, lon: longitude });
  }
  return stops.slice(0, MAX_NEARBY);
};
