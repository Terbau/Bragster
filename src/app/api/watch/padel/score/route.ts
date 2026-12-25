import { readJson } from "@/app/api/mobile/_lib/handler";
import {
  PadelMatchAlreadyScoredError,
  savePadelMatchScore,
} from "@/app/padel/_lib/scores";
import { getWatchPadelGame } from "@/app/padel/_lib/watch";
import { ZodError, z } from "zod";
import { withWatchUser } from "../../_lib/handler";

const TeamScoresSchema = z.object({
  team1Score: z.number().int().min(0),
  team2Score: z.number().int().min(0),
});

const ScoreSchema = TeamScoresSchema.extend({
  gameId: z.string().min(1),
  matchId: z.string().min(1),
  /** The score that's corrected, as the watch showed it */
  replaces: TeamScoresSchema.optional(),
});

/** "scored" is when the match already had another score, which is kept */
type Result = "saved" | "scored" | "refused";

/** Whether trying again won't help, unlike when the database is down */
const isRefusal = (error: unknown) =>
  error instanceof ZodError ||
  // The messages meant for users are plain errors, see `toErrorResponse`
  (error instanceof Error && error.constructor === Error);

/**
 * Saves a score and answers with what to play next. The watch can send a
 * score late or twice, so a score entered elsewhere is never replaced. A
 * correction only replaces the score it was made from.
 *
 * It's a 200 also when the score isn't saved, with why in `result`. Without
 * internet, the phone can answer the watch with a 404 of its own, so the
 * watch keeps the score and tries again after any other answer.
 */
export const POST = withWatchUser(async (request, { userId }) => {
  let result: Result = "saved";
  let playing: string | undefined;
  try {
    const { gameId, matchId, replaces, ...score } = ScoreSchema.parse(
      await readJson(request),
    );
    playing = gameId;
    await savePadelMatchScore(userId, gameId, matchId, score, {
      keepExisting: true,
      replaces,
    });
  } catch (error) {
    if (error instanceof PadelMatchAlreadyScoredError) result = "scored";
    else if (isRefusal(error)) result = "refused";
    else throw error;
  }
  return { result, game: await getWatchPadelGame(userId, playing) };
});
