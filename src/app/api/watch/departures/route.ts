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

/** Like "NSR:StopPlace:41613,NSR:StopPlace:42660" */
const StopsSchema = z
  .string()
  .regex(/^NSR:StopPlace:\d+(,NSR:StopPlace:\d+){0,3}$/)
  .transform((ids) => ids.split(","));

/**
 * The next departures from the user's pinned stops, in the order pinned, or
 * from the stops in `?stops=`. `?count=` is how many for each stop, as a
 * glance has little memory.
 */
export const GET = withWatchUser(async (request, { userId }) => {
  const { searchParams } = request.nextUrl;
  const count = CountSchema.parse(searchParams.get("count") ?? undefined);
  const ids = searchParams.get("stops");
  const wanted =
    ids !== null
      ? StopsSchema.parse(ids).map((stopId) => ({ stopId }))
      : await prisma.pinnedBusStop.findMany({
          where: { userId },
          orderBy: { position: "asc" },
        });
  return { stops: await fetchWatchStops(wanted, count) };
});
