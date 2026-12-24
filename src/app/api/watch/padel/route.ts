import { getWatchPadelGame } from "@/app/padel/_lib/watch";
import { withWatchUser } from "../_lib/handler";

/** The game being played, null when there's none */
export const GET = withWatchUser(async (_request, { userId }) => ({
  game: await getWatchPadelGame(userId),
}));
