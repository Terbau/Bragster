import {
  type PadelFormatName,
  getCurrentPadelSeries,
  getPadelGameStatus,
  getPadelStandings,
  getSittingOut,
  isPadelMatchDone,
  isPadelMatchPlayed,
  isPadelMatchSkipped,
  isPadelRoundPlayed,
  padelCourtName,
} from "./padel";
import { type PadelMatchRating, padelPlayerKey } from "./padelStats";

// A padel game, cut down to what a watch needs to keep score. The watch shows
// the teams as they stand on the court: the opponents at the top, on the other
// side of the net, and your own team at the bottom.

/** Enough to keep score for a while without a connection */
const MAX_MATCHES = 8;
/** The same for whole rounds, together with the ones to correct scores in */
const MAX_ROUND_MATCHES = 16;

interface Match {
  id: string;
  court: number;
  team1: string[];
  team2: string[];
  team1Score: number | null;
  team2Score: number | null;
  isSkipped: boolean;
}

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
    matches: Match[];
  }[];
}

interface WatchPadelTeams {
  id: string;
  /** Like "Court 1" */
  court: string;
  /** Whether the watch's owner plays in it */
  mine: boolean;
  top: string[];
  bottom: string[];
  /** Which team is at the bottom, to send the score back the right way */
  bottomIsTeam1: boolean;
}

export interface WatchPadelMatch extends WatchPadelTeams {
  /** Like "Round 2/7" */
  round: string;
}

/** Something for the team at the top, and for the one at the bottom */
type TopAndBottom = [number, number];

export interface WatchPadelRoundMatch extends WatchPadelTeams {
  /** Null until it's been played */
  score: TopAndBottom | null;
  /** Ended early without a score */
  skipped: boolean;
  /** Each team's rating before the match. Null when the game has no ratings. */
  rating: TopAndBottom | null;
  /** How much the match changed each player's rating, once it's been played */
  change: TopAndBottom | null;
}

export interface WatchPadelRound {
  id: string;
  /** Like "Round 2/7" */
  name: string;
  /** Who doesn't play in it */
  rests: string[];
  /** In court order */
  matches: WatchPadelRoundMatch[];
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
  /**
   * The rounds played last, the one being played and the ones after it, to
   * enter only the final scores of every court, and to correct them
   */
  rounds: WatchPadelRound[];
  /** Set when the game is over */
  finished: {
    winner: string;
    points: number;
    /** Where the owner of the watch ended up, null when they didn't play */
    rank: number | null;
  } | null;
}

/**
 * `myKey` is the user's name in the space, see `padelPlayerKey`. `ratings` are
 * the ones in the game's matches, null when the game doesn't track them.
 */
export const buildWatchPadelGame = (
  game: Game,
  myKey: string | null,
  canScore: boolean,
  ratings: Record<string, PadelMatchRating> | null = null,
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
  const toTeams = (match: Match): WatchPadelTeams => {
    const bottomIsTeam1 = !(me !== null && match.team2.includes(me));
    return {
      id: match.id,
      court: padelCourtName(game.courtNames, match.court),
      mine: plays(match),
      top: names(bottomIsTeam1 ? match.team2 : match.team1),
      bottom: names(bottomIsTeam1 ? match.team1 : match.team2),
      bottomIsTeam1,
    };
  };
  const roundName = (index: number) =>
    `Round ${index + 1}/${status.totalRounds}`;

  const { rounds } = getCurrentPadelSeries(game.rounds);
  const currentIndex = rounds.findIndex((round) => !isPadelRoundPlayed(round));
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

  // At least the last round, the current one and the next, also with many
  // courts. The rounds before the current one have all been played.
  const courts = rounds[0]?.matches.length || 1;
  const played = currentIndex === -1 ? rounds.length : currentIndex;
  const ahead = Math.min(
    rounds.length - played,
    Math.max(2, Math.floor(MAX_MATCHES / courts)),
  );
  const roundCount = Math.max(3, Math.floor(MAX_ROUND_MATCHES / courts));
  const firstRound = Math.max(0, played + ahead - roundCount);

  const winner = status.isFinished ? getPadelStandings(game) : [];
  return {
    id: game.id,
    name: game.name,
    points: game.pointsPerMatch,
    canScore,
    sittingOut: rests[currentIndex] ?? false,
    matches: ordered.slice(0, MAX_MATCHES).map(({ match, index }) => ({
      ...toTeams(match),
      round: roundName(index),
    })),
    rounds: rounds.slice(firstRound, played + ahead).map(
      (round, index): WatchPadelRound => ({
        id: round.id,
        name: roundName(firstRound + index),
        rests: getSittingOut(game.players, round).map((player) => player.name),
        matches: round.matches.map((match) => {
          const teams = toTeams(match);
          const order = (team1: number, team2: number): TopAndBottom =>
            teams.bottomIsTeam1 ? [team2, team1] : [team1, team2];
          const rating = ratings?.[match.id];
          const isPlayed = isPadelMatchPlayed(match);
          // Partners always change by the same amount
          const change = (team: string[]) =>
            rating?.players[team[0]]?.change ?? 0;
          return {
            ...teams,
            score: isPlayed
              ? order(match.team1Score ?? 0, match.team2Score ?? 0)
              : null,
            skipped: isPadelMatchSkipped(match),
            rating: rating
              ? order(rating.team1Rating, rating.team2Rating)
              : null,
            change:
              rating && isPlayed
                ? order(change(match.team1), change(match.team2))
                : null,
          };
        }),
      }),
    ),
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
