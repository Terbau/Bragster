import { MAX_WATCH_DEPARTURES, fetchWatchStops } from "@/lib/watchDepartures";
import { prisma } from "@/prisma";
import { z } from "zod";
import { withWatchUser } from "../_lib/handler";

const CountSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_WATCH_DEPARTURES)
  .catch(MAX_WATCH_DEPARTURES);

/**
 * The next departures from the user's pinned stops, in the order pinned.
 * `?count=` is how many for each stop, as a glance has little memory.
 */
export const GET = withWatchUser(async (request, { userId }) => {
  const count = CountSchema.parse(
    request.nextUrl.searchParams.get("count") ?? undefined,
  );
  const pinned = await prisma.pinnedBusStop.findMany({
    where: { userId },
    orderBy: { position: "asc" },
  });
  return { stops: await fetchWatchStops(pinned, count) };
});
