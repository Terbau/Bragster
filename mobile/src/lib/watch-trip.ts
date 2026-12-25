import { api } from "./api";
import { createTripSender } from "./trip-sender";

/** The trip being followed, for a linked Garmin watch. See garmin/. */
export const watchTrip = createTripSender((state) =>
  api("/api/mobile/watch/trip", {
    method: state ? "PUT" : "DELETE",
    body: state ?? undefined,
  }),
);
