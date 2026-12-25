import { readJson } from "@/app/api/mobile/_lib/handler";
import { fetchWatchNearby } from "@/lib/watchDepartures";
import { prisma } from "@/prisma";
import { z } from "zod";
import { withWatchUser } from "../_lib/handler";

const PlaceSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
});

/**
 * The stops around the watch that aren't pinned, without departures. Where it
 * is comes in the body rather than the address, so it doesn't end up in logs.
 */
export const POST = withWatchUser(async (request, { userId }) => {
  const place = PlaceSchema.parse(await readJson(request));
  const pinned = await prisma.pinnedBusStop.findMany({
    where: { userId },
    select: { stopId: true },
  });
  return {
    stops: await fetchWatchNearby(
      place,
      pinned.map((stop) => stop.stopId),
    ),
  };
});
