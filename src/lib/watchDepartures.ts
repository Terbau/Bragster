/**
 * The next departures from some stops, from Entur, cut down to what fits on a
 * watch. The phone app asks Entur itself, see mobile/src/lib/entur.ts.
 */

const JOURNEY_PLANNER_URL = "https://api.entur.io/journey-planner/v3/graphql";
const TIMEOUT_MS = 8_000;
export const MAX_WATCH_DEPARTURES = 8;

const QUERY = `
query WatchDepartures($ids: [String]!, $count: Int!) {
  stopPlaces(ids: $ids) {
    id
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
      destinationDisplay { frontText }
      quay { publicCode }
      serviceJourney { line { publicCode } }
    }
  }
}`;

interface StopPlace {
  id: string;
  latitude: number | null;
  longitude: number | null;
  quays: { id: string }[] | null;
  estimatedCalls: {
    realtime: boolean;
    cancellation: boolean;
    expectedDepartureTime: string;
    destinationDisplay: { frontText: string | null } | null;
    quay: { publicCode: string | null } | null;
    serviceJourney: { line: { publicCode: string | null } };
  }[];
}

export interface WatchStop {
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
  }[];
}

export const toWatchStops = (
  pinned: { stopId: string; name: string }[],
  stopPlaces: (StopPlace | null)[],
): WatchStop[] =>
  pinned.map(({ stopId, name }) => {
    const stop = stopPlaces.find((place) => place?.id === stopId);
    const hasPlatforms = (stop?.quays?.length ?? 0) > 1;
    return {
      name,
      lat: stop?.latitude ?? null,
      lon: stop?.longitude ?? null,
      departures: (stop?.estimatedCalls ?? [])
        .filter((call) => !call.cancellation)
        .map((call) => ({
          line: call.serviceJourney.line.publicCode ?? "?",
          // "Lohove via sentrum" is too long for a watch
          to: (call.destinationDisplay?.frontText ?? "")
            .split(" via ")[0]
            .trim(),
          at: Math.floor(Date.parse(call.expectedDepartureTime) / 1000),
          live: call.realtime,
          platform: hasPlatforms ? call.quay?.publicCode || null : null,
        })),
    };
  });

export const fetchWatchStops = async (
  pinned: { stopId: string; name: string }[],
  count = MAX_WATCH_DEPARTURES,
): Promise<WatchStop[]> => {
  if (pinned.length === 0) return [];
  const response = await fetch(JOURNEY_PLANNER_URL, {
    method: "POST",
    // Entur asks every client to say who it is, the same as the phone app does
    headers: {
      "ET-Client-Name": "bragster-mobile",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        ids: pinned.map((stop) => stop.stopId),
        count,
      },
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as {
    data?: { stopPlaces?: (StopPlace | null)[] | null } | null;
  } | null;
  if (!response.ok || !body?.data?.stopPlaces) {
    throw new Error(`Entur sent no departures (${response.status})`);
  }
  return toWatchStops(pinned, body.data.stopPlaces);
};
