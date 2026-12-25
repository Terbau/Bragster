import { prisma } from "@/prisma";
import {
  type WatchTrip,
  type WatchTripState,
  toWatchTrip,
} from "@/utils/watchTrip";

/**
 * Keeps the trip for the user's watch, in place of the one before. Resolves
 * with whether it was: without a linked watch, nothing is stored.
 */
export const saveWatchTrip = async (userId: string, state: WatchTripState) => {
  if ((await prisma.watch.count({ where: { userId } })) === 0) return false;
  await prisma.watchTrip.upsert({
    where: { userId },
    create: { userId, state },
    // Set also when nothing else has changed, as it's how old the trip is
    update: { state, updatedAt: new Date() },
  });
  return true;
};

export const deleteWatchTrip = (userId: string) =>
  prisma.watchTrip.deleteMany({ where: { userId } });

/** The trip the user is on, null when there's none */
export const getWatchTrip = async (
  userId: string,
): Promise<WatchTrip | null> => {
  const stored = await prisma.watchTrip.findUnique({ where: { userId } });
  if (!stored) return null;
  const trip = toWatchTrip(stored.state, stored.updatedAt);
  // The phone never said it ended, like when it ran out of power
  if (!trip) {
    await prisma.watchTrip.deleteMany({
      where: { userId, updatedAt: stored.updatedAt },
    });
  }
  return trip;
};
