import { useEffect, useRef } from "react";
import { api } from "./api";
import { useBusPreferences } from "./bus-preferences";
import { useWatches } from "./queries";
import { watchTrip } from "./watch-trip";

/**
 * Keeps the pinned stops on a linked Garmin watch the same as on the phone,
 * and knows whether there's a watch to send a trip to.
 * Both are only kept on the phone, so without a watch they aren't sent
 * anywhere.
 */
export function useSyncWatch(isSignedIn: boolean) {
  const { loaded, favoriteStops } = useBusPreferences();
  const { data: watches } = useWatches({ enabled: isSignedIn });
  const hasWatch = isSignedIn && (watches?.length ?? 0) > 0;
  const stops = JSON.stringify(
    favoriteStops.map(({ id, name }) => ({ id, name })),
  );
  const synced = useRef<string | null>(null);

  useEffect(() => watchTrip.setLinked(hasWatch), [hasWatch]);

  useEffect(() => {
    if (!hasWatch) {
      synced.current = null;
      return;
    }
    if (!loaded || synced.current === stops) return;
    synced.current = stops;
    api("/api/mobile/watch/stops", {
      method: "PUT",
      body: { stops: JSON.parse(stops) },
    }).catch(() => {
      // Sent again with the next change, or when the app is opened again
      synced.current = null;
    });
  }, [hasWatch, loaded, stops]);
}
