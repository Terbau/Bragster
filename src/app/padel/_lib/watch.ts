import { prisma } from "@/prisma";
import { padelGameInclude } from "@/types/padel";
import { getPadelGameStatus } from "@/utils/padel";
import { buildPadelMatchRatings } from "@/utils/padelStats";
import { type WatchPadelGame, buildWatchPadelGame } from "@/utils/watchPadel";
import { getAllPadelGames } from "./players";
import { canHostPadel, getPadelSpaceRole } from "./server";

/** A game that hasn't been touched for this long isn't being played */
const ACTIVE_MS = 3 * 24 * 60 * 60 * 1000;
/** How long the result of a finished game is shown */
const RESULT_MS = 3 * 60 * 60 * 1000;

/**
 * The game the user is playing: the latest unfinished one in their spaces, or
 * the result of one that just finished. Null when there's none. With `gameId`,
 * that game.
 */
export const getWatchPadelGame = async (
  userId: string,
  gameId?: string,
): Promise<WatchPadelGame | null> => {
  const games = await prisma.padelGame.findMany({
    where: {
      ...(gameId
        ? { id: gameId }
        : { updatedAt: { gte: new Date(Date.now() - ACTIVE_MS) } }),
      space: {
        OR: [
          { ownerId: userId },
          { hosts: { some: { userId } } },
          { links: { some: { userId } } },
        ],
      },
    },
    include: padelGameInclude,
    orderBy: { updatedAt: "desc" },
    take: 10,
  });
  const game = gameId
    ? games[0]
    : (games.find((candidate) => !getPadelGameStatus(candidate).isFinished) ??
      games.find(
        (candidate) => Date.now() - candidate.updatedAt.getTime() < RESULT_MS,
      ));
  if (!game) return null;

  const [link, role, ratings] = await Promise.all([
    prisma.padelPlayerLink.findUnique({
      where: { spaceId_userId: { spaceId: game.spaceId, userId } },
      select: { key: true },
    }),
    getPadelSpaceRole(game.spaceId, userId),
    game.trackRatings
      ? getAllPadelGames(game.spaceId).then((all) =>
          buildPadelMatchRatings(all, game.id),
        )
      : null,
  ]);
  return buildWatchPadelGame(
    game,
    link?.key ?? null,
    canHostPadel(role),
    ratings,
  );
};
