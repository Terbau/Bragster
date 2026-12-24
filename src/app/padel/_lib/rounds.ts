// Changing the rounds of a game. Not server actions, so they can't be called
// from the browser.

import { randomUUID } from "node:crypto";
import type { Prisma } from "@/lib/generated/prisma";
import { padelGameInclude } from "@/types/padel";
import {
  type PadelDrawnMatch,
  drawMexicanoRound,
  isMexicanoPadelFormat,
  isPadelRoundPlayed,
  isPadelRoundStarted,
  padelSeed,
} from "@/utils/padel";

type Transaction = Prisma.TransactionClient;

/**
 * Locks the game until the transaction ends, so changes to the same game made
 * at the same time (like two scores saved at once) run one after the other.
 */
export const lockGame = (tx: Transaction, gameId: string) =>
  tx.$queryRaw`SELECT "id" FROM "PadelGame" WHERE "id" = ${gameId} FOR UPDATE`;

type DrawGame = Parameters<typeof drawMexicanoRound>[0] & { id: string };

/** The next Mexicano round, drawn from the scores of the rounds so far */
export const drawRound = (game: DrawGame, position: number) => {
  const round = { id: randomUUID(), position, series: 1 };
  const matches = drawMexicanoRound(game, padelSeed(game.id)).map(
    (match, index) => ({
      id: randomUUID(),
      roundId: round.id,
      court: index + 1,
      team1: match.team1,
      team2: match.team2,
    }),
  );
  return { rounds: [round], matches };
};

const isSameDraw = (
  drawn: PadelDrawnMatch[],
  matches: { team1: string[]; team2: string[] }[],
) =>
  drawn.length === matches.length &&
  drawn.every(
    (match, index) =>
      match.team1.join() === matches[index].team1.join() &&
      match.team2.join() === matches[index].team2.join(),
  );

/**
 * Keeps the rounds of a Mexicano in step with the scores. The next round is
 * drawn as soon as every match so far has a score, and drawn again when a
 * score changes before it has started. A round drawn before a score was
 * cleared, or beyond the planned number of rounds, is removed.
 */
export const syncMexicanoRounds = async (tx: Transaction, gameId: string) => {
  const game = await tx.padelGame.findUniqueOrThrow({
    where: { id: gameId },
    include: padelGameInclude,
  });
  if (!isMexicanoPadelFormat(game.format)) return;
  const planned = game.plannedRounds ?? game.rounds.length;
  const seed = padelSeed(game.id);

  let rounds = game.rounds;
  const removed: string[] = [];
  // The first round is random, so it stays
  while (rounds.length > 1) {
    const last = rounds[rounds.length - 1];
    const earlier = rounds.slice(0, -1);
    if (
      isPadelRoundStarted(last) ||
      (rounds.length <= planned &&
        earlier.every(isPadelRoundPlayed) &&
        isSameDraw(
          drawMexicanoRound({ ...game, rounds: earlier }, seed),
          last.matches,
        ))
    ) {
      break;
    }
    removed.push(last.id);
    rounds = earlier;
  }

  if (removed.length > 0) {
    await tx.padelRound.deleteMany({ where: { id: { in: removed } } });
  }
  if (rounds.length < planned && rounds.every(isPadelRoundPlayed)) {
    const next = drawRound(
      { ...game, rounds },
      Math.max(-1, ...rounds.map((round) => round.position)) + 1,
    );
    await tx.padelRound.createMany({
      data: next.rounds.map((round) => ({ ...round, gameId })),
    });
    await tx.padelMatch.createMany({ data: next.matches });
  }
};
