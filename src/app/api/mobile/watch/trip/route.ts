import { deleteWatchTrip, saveWatchTrip } from "@/lib/watchTrip";
import { WatchTripStateSchema } from "@/utils/watchTrip";
import { readJson, withMobileUser } from "../../_lib/handler";

/** What the trip shows now, for the user's watch */
export const PUT = withMobileUser(async (request, { user }) => ({
  saved: await saveWatchTrip(
    user.id,
    WatchTripStateSchema.parse(await readJson(request)),
  ),
}));

/** The trip was ended */
export const DELETE = withMobileUser(async (_request, { user }) => {
  await deleteWatchTrip(user.id);
  return null;
});
