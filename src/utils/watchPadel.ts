import {
  type PadelFormatName,
  getCurrentPadelSeries,
  getPadelGameStatus,
  getPadelStandings,
  isPadelMatchDone,
  padelCourtName,
} from "./padel";
import { padelPlayerKey } from "./padelStats";

// A padel game, cut down to what a watch needs to keep score. The watch shows
// the teams as they stand on the court: the opponents at the top, on the other
// side of the net, and your own team at the bottom.

/** Enough to keep score for a while without a connection */
const MAX_MATCHES = 8;

interface Game {
  id: string;
  name: string;
  format: PadelFormatName;
  plannedRounds: number | null;
  pointsPerMatch: number;
  courtNames: string[];
  players: { id: string; name: string }[];
  rounds: {
    id: string;
    series: number;
    matches: {
      id: string;
      court: number;
      team1: string[];
      team2: string[];
      team1Score: number | null;
      team2Score: number | null;
      isSkipped: boolean;
    }[];
  }[];
}

export interface WatchPadelMatch {
  id: string;
  /** Like "Round 2/7" */
  round: string;
  /** Like "Court 1" */
  court: string;
  /** Whether the watch's owner plays in it */
  mine: boolean;
  top: string[];
  bottom: string[];
  /** Which team is at the bottom, to send the score back the right way */
  bottomIsTeam1: boolean;
}

export interface WatchPadelGame {
  id: string;
  name: string;
  points: number;
  /** Whether the user may save scores: the owner and hosts of the space */
  canScore: boolean;
  /** Whether the owner of the watch rests in the round being played */
  sittingOut: boolean;
  /** The match to show first, and the ones to go on to after it */
  matches: WatchPadelMatch[];
  /** Set when the game is over */
  finished: {
    winner: string;
    points: number;
    /** Where the owner of the watch ended up, null when they didn't play */
    rank: number | null;
  } | null;
}

/** `myKey` is the user's name in the space, see `padelPlayerKey` */
export const buildWatchPadelGame = (
  game: Game,
  myKey: string | null,
  canScore: boolean,
): WatchPadelGame => {
  const status = getPadelGameStatus(game);
  const me =
    game.players.find((player) => padelPlayerKey(player.name) === myKey)?.id ??
    null;
  const names = (team: string[]) =>
    team.map(
      (id) => game.players.find((player) => player.id === id)?.name ?? "?",
    );
  const plays = (match: { team1: string[]; team2: string[] }) =>
    me !== null && (match.team1.includes(me) || match.team2.includes(me));

  const { rounds } = getCurrentPadelSeries(game.rounds);
  const currentIndex = rounds.findIndex(
    (round) => !round.matches.every(isPadelMatchDone),
  );
  const left = rounds.flatMap((round, index) =>
    round.matches
      .filter((match) => !isPadelMatchDone(match))
      .map((match) => ({ match, index, mine: plays(match) })),
  );
  const rests = rounds.map(
    (round) => me !== null && !round.matches.some(plays),
  );
  // Your own matches, and the ones to keep score in while you rest. If you're
  // done with a round before another court is, your next match comes first.
  const next = left.filter((item) => item.mine || rests[item.index]);
  const othersNow = left.filter(
    (item) => item.index === currentIndex && !next.includes(item),
  );
  const ordered = [...next, ...othersNow];

  const winner = status.isFinished ? getPadelStandings(game) : [];
  return {
    id: game.id,
    name: game.name,
    points: game.pointsPerMatch,
    canScore,
    sittingOut: rests[currentIndex] ?? false,
    matches: ordered.slice(0, MAX_MATCHES).map(({ match, index, mine }) => {
      const bottomIsTeam1 = !(me !== null && match.team2.includes(me));
      return {
        id: match.id,
        round: `Round ${index + 1}/${status.totalRounds}`,
        court: padelCourtName(game.courtNames, match.court),
        mine,
        top: names(bottomIsTeam1 ? match.team2 : match.team1),
        bottom: names(bottomIsTeam1 ? match.team1 : match.team2),
        bottomIsTeam1,
      };
    }),
    finished: winner[0]
      ? {
          winner: winner[0].name,
          // Whole numbers only, compensation can give a tenth
          points: Math.round(winner[0].total),
          rank: winner.find((row) => row.playerId === me)?.rank ?? null,
        }
      : null,
  };
};
