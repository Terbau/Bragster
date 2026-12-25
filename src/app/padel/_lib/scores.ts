// Saving scores, for the server actions and the watch. Not server actions, so
// they can't be called from the browser with someone else's user id.

import { prisma } from "@/prisma";
import { PadelMatchScoreSchema } from "@/types/padel";
import { isMexicanoPadelFormat, isPadelMatchPlayed } from "@/utils/padel";
import type { z } from "zod";
import { lockGame, syncMexicanoRounds } from "./rounds";
import { getHostedGame } from "./server";

/** The match already has another score, and it was asked to be kept */
export class PadelMatchAlreadyScoredError extends Error {}

/**
 * Saves the score of a match, as a user who has to host the game's space.
 * With `keepExisting`, a match that already has another score isn't changed,
 * for a watch that sends a score long after it was entered. A correction
 * `replaces` the score it was made from, but not one entered since.
 */
export const savePadelMatchScore = async (
  userId: string,
  gameId: string,
  matchId: string,
  input: z.infer<typeof PadelMatchScoreSchema>,
  {
    keepExisting = false,
    replaces,
  }: {
    keepExisting?: boolean;
    replaces?: { team1Score: number; team2Score: number };
  } = {},
) => {
  const { team1Score, team2Score } = PadelMatchScoreSchema.parse(input);
  const game = await getHostedGame(gameId, userId);

  if (
    team1Score !== null &&
    team2Score !== null &&
    team1Score + team2Score !== game.pointsPerMatch
  ) {
    throw new Error(`The scores must add up to ${game.pointsPerMatch}`);
  }

  return prisma.$transaction(async (tx) => {
    await lockGame(tx, gameId);
    // A Mexicano round can have been drawn again in the meantime
    const match = await tx.padelMatch.findFirst({
      where: { id: matchId, round: { gameId } },
    });
    if (!match) {
      throw new Error("Match not found, reload the game");
    }
    if (keepExisting && isPadelMatchPlayed(match)) {
      if (match.team1Score === team1Score && match.team2Score === team2Score) {
        return match;
      }
      const isExpected =
        match.team1Score === replaces?.team1Score &&
        match.team2Score === replaces?.team2Score;
      if (!isExpected) {
        throw new PadelMatchAlreadyScoredError("The match already has a score");
      }
    }
    // A score for a match that was ended early brings it back
    const updated = await tx.padelMatch.update({
      where: { id: matchId },
      data: { team1Score, team2Score, isSkipped: false },
    });
    await tx.padelGame.update({
      where: { id: gameId },
      data: { updatedAt: new Date() },
    });
    if (isMexicanoPadelFormat(game.format)) {
      await syncMexicanoRounds(tx, gameId);
    }
    return updated;
  });
};
