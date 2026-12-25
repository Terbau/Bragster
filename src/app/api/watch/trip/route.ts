import { getWatchTrip } from "@/lib/watchTrip";
import { withWatchUser } from "../_lib/handler";

/** The trip followed in the phone app, null when there's none */
export const GET = withWatchUser(async (_request, { userId }) => ({
  trip: await getWatchTrip(userId),
}));
