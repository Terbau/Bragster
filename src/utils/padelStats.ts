// Player statistics across all of a user's padel games. Players are only
// names, so the same name (ignoring case) in different games is the same
// player.

import {
  type PadelFormatName,
  getPadelGameStatus,
  getPadelStandings,
  isPadelMatchPlayed,
  isWinResultPadelFormat,
} from "./padel";

export const padelPlayerKey = (name: string) => name.trim().toLowerCase();

export const PADEL_START_RATING = 1000;
/** How much one match can move a rating */
const RATING_K = 64;
/**
 * How much one match of a Win ELO Americano or Win ELO Mexicano can move a
 * rating, where only the result counts. A win between equal teams gives half
 * of it.
 */
const RESULT_RATING_K = 20;
/** A team this much higher rated is expected to win about 76% of the points */
const RATING_SCALE = 800;
/** Weight given to the lower-rated teammate when `softenSkillGaps` is enabled */
const WEAKEST_LINK_WEIGHT = 0.65;
/** Within-team rating gap at which ELO stakes halve when `softenSkillGaps` is enabled */
const GAP_DAMPEN_SCALE = 200;
/** Fallback minimum matches for a highlight when fewer than 4 players meet the main threshold */
const MIN_HIGHLIGHT_MATCHES = 2;
/** Matches with a partner or against an opponent for an all-time highlight */
const ALL_TIME_HIGHLIGHT_MATCHES = 15;
/** Matches with a partner or against an opponent for a monthly highlight */
const MONTHLY_HIGHLIGHT_MATCHES = 5;
/** A player needs this many qualifying people in a role before the higher threshold applies */
const MIN_QUALIFYING_HIGHLIGHT_PLAYERS = 4;

export interface PadelRecord {
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  pointsWon: number;
  pointsLost: number;
}

export interface PadelPlayerSummary extends PadelRecord {
  key: string;
  /** The spelling from the latest game */
  name: string;
  rating: number;
  /** Games with at least one match played */
  games: number;
  /** Finished games won */
  gamesWon: number;
  lastPlayedAt: string;
  /**
   * Every game the player has played, oldest first. Days depend on the
   * viewer's time zone, so earlier days are worked out from this where it's
   * shown, see `getPadelPlayersOnDay`.
   */
  timeline: PadelTimelineGame[];
}

export type PadelRecentGame = Pick<
  PadelPlayerGame,
  "createdAt" | "ratingBefore" | "ratingChange"
>;

/** A game in a player's timeline */
export interface PadelTimelineGame {
  gameId: string;
  createdAt: string;
  /** Rounded, like `rating` */
  ratingBefore: number;
  /** Matches played in the game */
  matches: number;
  wins: number;
  /** Won the game, once it's finished */
  wonGame: boolean;
}

export interface PadelPlayerRelation extends PadelRecord {
  key: string;
  name: string;
}

export interface PadelPlayerGame {
  gameId: string;
  name: string;
  format: PadelFormatName;
  createdAt: string;
  rank: number;
  playerCount: number;
  total: number;
  matches: number;
  wins: number;
  isFinished: boolean;
  /** Rounded, like `rating` */
  ratingBefore: number;
  ratingChange: number;
}

export type PadelMatchOutcome = "W" | "D" | "L";

export interface PadelPlayerMonthStats extends PadelRecord {
  /** Calendar month in UTC, like `2026-11` */
  month: string;
  /** Rating at the end of the month */
  rating: number;
  /** How much the rating changed during the month */
  ratingChange: number;
  /** Place among everyone who played this month, 1 is the highest */
  ratingRank: number;
  /** How many players played in this month */
  playerCount: number;
  /** Games with at least one match played in this month */
  games: number;
  /** Finished games won in this month */
  gamesWon: number;
  /** Last game played in this month */
  lastPlayedAt: string;
  /** The last matches in this month, newest first */
  form: PadelMatchOutcome[];
  partners: PadelPlayerRelation[];
  opponents: PadelPlayerRelation[];
  bestPartner: PadelPlayerRelation | null;
  toughestOpponent: PadelPlayerRelation | null;
  favouriteOpponent: PadelPlayerRelation | null;
}

export interface PadelPlayerProfile
  extends Omit<PadelPlayerSummary, "timeline"> {
  /** Place on the rating list, 1 is the highest */
  ratingRank: number;
  playerCount: number;
  /** The last matches, newest first */
  form: PadelMatchOutcome[];
  partners: PadelPlayerRelation[];
  opponents: PadelPlayerRelation[];
  bestPartner: PadelPlayerRelation | null;
  toughestOpponent: PadelPlayerRelation | null;
  favouriteOpponent: PadelPlayerRelation | null;
  /** Newest first */
  history: PadelPlayerGame[];
  /** Stats broken down by calendar month, newest month first */
  months: PadelPlayerMonthStats[];
}

export interface PadelStatsGame {
  id: string;
  name: string;
  format: PadelFormatName;
  plannedRounds: number | null;
  /** Whether results from this game change the ratings */
  trackRatings?: boolean;
  /** Whether team ratings use 65/35 weakest-link weighting and gap-dampened stakes */
  softenSkillGaps?: boolean;
  createdAt: Date | string;
  players: { id: string; name: string; initialRating?: number | null }[];
  rounds: {
    id: string;
    series: number;
    matches: {
      id?: string;
      team1: string[];
      team2: string[];
      team1Score: number | null;
      team2Score: number | null;
      isSkipped?: boolean;
    }[];
  }[];
}

/**
 * The ratings in a match, as they were when it was played. For a match that
 * hasn't been played yet, they're the ratings now, and nothing has changed.
 */
export interface PadelMatchRating {
  /** Each team's average rating before the match */
  team1Rating: number;
  team2Rating: number;
  /** Each player's rating before the match and how much it changed, by id */
  players: Record<string, { before: number; change: number }>;
}

interface PlayerMonthData extends PadelRecord {
  month: string;
  ratingValue: number;
  ratingStart: number;
  games: number;
  gamesWon: number;
  lastPlayedAt: string;
  outcomes: PadelMatchOutcome[];
  partners: Record<string, PadelPlayerRelation>;
  opponents: Record<string, PadelPlayerRelation>;
}

interface PlayerData extends Omit<PadelPlayerSummary, "timeline"> {
  ratingValue: number;
  outcomes: PadelMatchOutcome[];
  partners: Record<string, PadelPlayerRelation>;
  opponents: Record<string, PadelPlayerRelation>;
  history: PadelPlayerGame[];
  months: Record<string, PlayerMonthData>;
}

const emptyRecord = (): PadelRecord => ({
  matches: 0,
  wins: 0,
  draws: 0,
  losses: 0,
  pointsWon: 0,
  pointsLost: 0,
});

const addResult = (record: PadelRecord, won: number, lost: number) => {
  record.matches++;
  record.pointsWon += won;
  record.pointsLost += lost;
  if (won > lost) record.wins++;
  else if (won < lost) record.losses++;
  else record.draws++;
};

/** Share of the points won, 0.5 when nothing has been played */
export const padelPointShare = (record: PadelRecord) =>
  record.pointsWon + record.pointsLost > 0
    ? record.pointsWon / (record.pointsWon + record.pointsLost)
    : 0.5;

const toIso = (date: Date | string) => new Date(date).toISOString();

/** Calendar month key in UTC, like `2026-11` */
export const padelMonthKey = (date: Date | string) => toIso(date).slice(0, 7);

const addRelation = (
  map: Record<string, PadelPlayerRelation>,
  other: PlayerData,
  won: number,
  lost: number,
) => {
  const relation = map[other.key] ?? {
    key: other.key,
    name: other.name,
    ...emptyRecord(),
  };
  addResult(relation, won, lost);
  map[other.key] = relation;
};

/**
 * The share of the points team 1 is expected to win, from the two teams'
 * average ratings
 */
export const padelExpectedShare = (team1Rating: number, team2Rating: number) =>
  1 / (1 + 10 ** ((team2Rating - team1Rating) / RATING_SCALE));

/**
 * Each team's chance to win, and the chance of a draw, when the scores add up
 * to `points`. Every point is taken as won with the expected share, apart from
 * the others.
 */
export const padelWinChances = (
  team1Rating: number,
  team2Rating: number,
  points: number,
) => {
  const share = Math.min(
    Math.max(padelExpectedShare(team1Rating, team2Rating), 1e-9),
    1 - 1e-9,
  );
  const chances = { team1: 0, team2: 0, draw: 0 };
  // Binomial probabilities, in logs so long matches don't underflow
  let logWays = 0;
  for (let won = 0; won <= points; won++) {
    const chance = Math.exp(
      logWays + won * Math.log(share) + (points - won) * Math.log(1 - share),
    );
    if (won * 2 > points) chances.team1 += chance;
    else if (won * 2 < points) chances.team2 += chance;
    else chances.draw += chance;
    logWays += Math.log(points - won) - Math.log(won + 1);
  }
  return chances;
};

/**
 * How much team 1's ratings change, from the share of the points it won
 * against the share it was expected to win
 */
const pointsRatingChange = (
  team1Rating: number,
  team2Rating: number,
  score1: number,
  score2: number,
) => {
  const expected = padelExpectedShare(team1Rating, team2Rating);
  const actual = score1 + score2 > 0 ? score1 / (score1 + score2) : 0.5;
  return RATING_K * (actual - expected);
};

/**
 * How much team 1's ratings change in a Win ELO Americano or Win ELO
 * Mexicano, from whether it won, drew or lost, against what it was expected
 * to get. The score only decides the result, apart from how many points were
 * played, which decides how likely the stronger team is to win.
 */
const resultRatingChange = (
  team1Rating: number,
  team2Rating: number,
  score1: number,
  score2: number,
) => {
  const chances = padelWinChances(team1Rating, team2Rating, score1 + score2);
  const expected = chances.team1 + chances.draw / 2;
  const actual = score1 > score2 ? 1 : score1 < score2 ? 0 : 0.5;
  return RESULT_RATING_K * (actual - expected);
};

/**
 * Effective rating of a team. Standard games use the simple average; games
 * with `softenSkillGaps` weight a pair 65/35 toward the lower-rated player.
 */
const effectiveTeamRating = (ratings: number[], softenGaps: boolean) => {
  if (ratings.length === 0) return PADEL_START_RATING;
  if (!softenGaps || ratings.length !== 2) {
    return ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length;
  }
  const low = Math.min(ratings[0], ratings[1]);
  const high = Math.max(ratings[0], ratings[1]);
  return WEAKEST_LINK_WEIGHT * low + (1 - WEAKEST_LINK_WEIGHT) * high;
};

/** Shrinks ELO stakes when either team has a large within-team rating gap */
const gapStakesMultiplier = (team1: number[], team2: number[]) => {
  const gap = (team: number[]) =>
    team.length >= 2 ? Math.max(...team) - Math.min(...team) : 0;
  const maxGap = Math.max(gap(team1), gap(team2));
  return 1 / (1 + (maxGap / GAP_DAMPEN_SCALE) ** 2);
};

/** A win by a team with less than this chance to win is an upset */
export const PADEL_UPSET_CHANCE = 1 / 3;

/**
 * Goes through every played match, oldest game first, and adds up records,
 * partners, opponents and an Elo style rating.
 *
 * The rating compares the share of the points a team wins with the share
 * expected from the two teams' average ratings, so beating a stronger team,
 * or beating a team by a lot, gives the most. In a Win ELO Americano or Win
 * ELO Mexicano, only the result counts: a win (1), draw (½) or loss (0) is
 * compared with what the team was expected to get from its chance to win, see
 * `padelWinChances`. A game with rating tracking turned off still counts its
 * matches, but its results don't change any rating.
 */
const collectPadelStats = (
  games: PadelStatsGame[],
  /** Filled with the ratings of every played match, by match id */
  matchRatings?: Record<string, PadelMatchRating>,
) => {
  const players: Record<string, PlayerData> = {};
  /** Matches not played yet, which get the ratings at the end */
  const upcoming: {
    id: string;
    softensGaps: boolean;
    team1: { id: string; player: PlayerData }[];
    team2: { id: string; player: PlayerData }[];
  }[] = [];
  const sorted = games
    .slice()
    .sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );

  for (const game of sorted) {
    const byResult = isWinResultPadelFormat(game.format);
    const tracksRatings = game.trackRatings !== false;
    const softensGaps = game.softenSkillGaps === true;
    const month = padelMonthKey(game.createdAt);
    const keyById: Record<string, string> = {};
    const ratingBefore: Record<string, number> = {};
    for (const player of game.players) {
      const key = padelPlayerKey(player.name);
      keyById[player.id] = key;
      const data = players[key];
      if (data) {
        // Games are oldest first, so the last spelling wins
        data.name = player.name;
      } else {
        const startRating = player.initialRating ?? PADEL_START_RATING;
        players[key] = {
          key,
          name: player.name,
          rating: startRating,
          ratingValue: startRating,
          games: 0,
          gamesWon: 0,
          lastPlayedAt: toIso(game.createdAt),
          ...emptyRecord(),
          outcomes: [],
          partners: {},
          opponents: {},
          history: [],
          months: {},
        };
      }
      ratingBefore[key] = players[key].ratingValue;
    }

    const playedInGame: Record<string, { matches: number; wins: number }> = {};
    for (const round of game.rounds) {
      for (const match of round.matches) {
        if (!isPadelMatchPlayed(match)) {
          if (matchRatings && match.id && !match.isSkipped) {
            const withPlayers = (ids: string[]) =>
              ids.map((id) => ({ id, player: players[keyById[id]] }));
            const team1 = withPlayers(match.team1);
            const team2 = withPlayers(match.team2);
            if ([...team1, ...team2].every((p) => p.player)) {
              upcoming.push({ id: match.id, softensGaps, team1, team2 });
            }
          }
          continue;
        }
        const team1 = match.team1.map((id) => players[keyById[id]]);
        const team2 = match.team2.map((id) => players[keyById[id]]);
        if (team1.some((p) => !p) || team2.some((p) => !p)) continue;
        const score1 = match.team1Score as number;
        const score2 = match.team2Score as number;

        const team1Values = team1.map((p) => p.ratingValue);
        const team2Values = team2.map((p) => p.ratingValue);
        const team1Rating = effectiveTeamRating(team1Values, softensGaps);
        const team2Rating = effectiveTeamRating(team2Values, softensGaps);
        const stakes = softensGaps
          ? gapStakesMultiplier(team1Values, team2Values)
          : 1;
        const change = !tracksRatings
          ? 0
          : stakes *
            (byResult
              ? resultRatingChange(team1Rating, team2Rating, score1, score2)
              : pointsRatingChange(team1Rating, team2Rating, score1, score2));

        if (matchRatings && match.id) {
          const players: PadelMatchRating["players"] = {};
          match.team1.forEach((id, index) => {
            players[id] = {
              before: Math.round(team1[index].ratingValue),
              change: Math.round(change),
            };
          });
          match.team2.forEach((id, index) => {
            players[id] = {
              before: Math.round(team2[index].ratingValue),
              change: Math.round(-change),
            };
          });
          matchRatings[match.id] = {
            team1Rating: Math.round(team1Rating),
            team2Rating: Math.round(team2Rating),
            players,
          };
        }

        const sides = [
          { team: team1, others: team2, won: score1, lost: score2, change },
          {
            team: team2,
            others: team1,
            won: score2,
            lost: score1,
            change: -change,
          },
        ];
        for (const side of sides) {
          for (const player of side.team) {
            player.ratingValue += side.change;
            addResult(player, side.won, side.lost);
            const outcome: PadelMatchOutcome =
              side.won > side.lost ? "W" : side.won < side.lost ? "L" : "D";
            player.outcomes.push(outcome);
            const inGame = playedInGame[player.key] ?? { matches: 0, wins: 0 };
            inGame.matches++;
            if (side.won > side.lost) inGame.wins++;
            playedInGame[player.key] = inGame;

            let monthData = player.months[month];
            if (!monthData) {
              monthData = {
                month,
                ratingValue: player.ratingValue,
                ratingStart: Math.round(ratingBefore[player.key]),
                games: 0,
                gamesWon: 0,
                lastPlayedAt: toIso(game.createdAt),
                ...emptyRecord(),
                outcomes: [],
                partners: {},
                opponents: {},
              };
              player.months[month] = monthData;
            }
            monthData.ratingValue = player.ratingValue;
            addResult(monthData, side.won, side.lost);
            monthData.outcomes.push(outcome);

            for (const partner of side.team) {
              if (partner === player) continue;
              addRelation(player.partners, partner, side.won, side.lost);
              addRelation(monthData.partners, partner, side.won, side.lost);
            }
            for (const opponent of side.others) {
              addRelation(player.opponents, opponent, side.won, side.lost);
              addRelation(monthData.opponents, opponent, side.won, side.lost);
            }
          }
        }
      }
    }

    const status = getPadelGameStatus(game);
    for (const standing of getPadelStandings(game)) {
      const key = keyById[standing.playerId];
      const inGame = playedInGame[key];
      if (!inGame) continue;
      const player = players[key];
      player.games++;
      if (status.isFinished && standing.rank === 1) player.gamesWon++;
      player.lastPlayedAt = toIso(game.createdAt);
      const monthData = player.months[month];
      if (monthData) {
        monthData.games++;
        if (status.isFinished && standing.rank === 1) monthData.gamesWon++;
        monthData.lastPlayedAt = toIso(game.createdAt);
        monthData.ratingValue = player.ratingValue;
      }
      player.history.push({
        gameId: game.id,
        name: game.name,
        format: game.format,
        createdAt: toIso(game.createdAt),
        rank: standing.rank,
        playerCount: game.players.length,
        total: standing.total,
        matches: inGame.matches,
        wins: inGame.wins,
        isFinished: status.isFinished,
        ratingBefore: Math.round(ratingBefore[key]),
        ratingChange: Math.round(player.ratingValue - ratingBefore[key]),
      });
    }
  }

  if (matchRatings) {
    for (const match of upcoming) {
      const ratings: PadelMatchRating["players"] = {};
      for (const { id, player } of [...match.team1, ...match.team2]) {
        ratings[id] = { before: Math.round(player.ratingValue), change: 0 };
      }
      const teamRating = (team: typeof match.team1) =>
        Math.round(
          effectiveTeamRating(
            team.map((p) => p.player.ratingValue),
            match.softensGaps,
          ),
        );
      matchRatings[match.id] = {
        team1Rating: teamRating(match.team1),
        team2Rating: teamRating(match.team2),
        players: ratings,
      };
    }
  }

  const list = Object.keys(players)
    .map((key) => players[key])
    .filter((player) => player.matches > 0);
  for (const player of list) {
    player.rating = Math.round(player.ratingValue);
    // Names of partners and opponents may have changed since
    const relationMaps = [
      player.partners,
      player.opponents,
      ...Object.values(player.months).flatMap((m) => [m.partners, m.opponents]),
    ];
    for (const relations of relationMaps) {
      for (const key of Object.keys(relations)) {
        relations[key].name = players[key].name;
      }
    }
  }
  list.sort(
    (a, b) => b.ratingValue - a.ratingValue || a.name.localeCompare(b.name),
  );
  return list;
};

const toRecord = (player: PlayerData) => ({
  key: player.key,
  name: player.name,
  rating: player.rating,
  games: player.games,
  gamesWon: player.gamesWon,
  lastPlayedAt: player.lastPlayedAt,
  matches: player.matches,
  wins: player.wins,
  draws: player.draws,
  losses: player.losses,
  pointsWon: player.pointsWon,
  pointsLost: player.pointsLost,
});

const toSummary = (player: PlayerData): PadelPlayerSummary => ({
  ...toRecord(player),
  timeline: player.history.map((game) => ({
    gameId: game.gameId,
    createdAt: game.createdAt,
    ratingBefore: game.ratingBefore,
    matches: game.matches,
    wins: game.wins,
    wonGame: game.isFinished && game.rank === 1,
  })),
});

/** Everyone who has played a match, highest rating first */
export const buildPadelPlayerSummaries = (games: PadelStatsGame[]) =>
  collectPadelStats(games).map(toSummary);

const isSameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/**
 * How much the rating changed on the last day the player played, in the
 * local time zone. `history` is newest first.
 */
export const getPadelDayRatingChange = (
  profile: {
    rating: number;
    history: PadelRecentGame[];
  },
  now: Date,
) => {
  if (profile.history.length === 0) return null;
  const day = new Date(profile.history[0].createdAt);
  const games = profile.history.filter((game) =>
    isSameDay(new Date(game.createdAt), day),
  );
  return {
    change: profile.rating - games[games.length - 1].ratingBefore,
    day,
    games: games.length,
    isToday: isSameDay(day, now),
  };
};

export interface PadelPlayerOnDay
  extends Pick<
    PadelPlayerSummary,
    "key" | "name" | "rating" | "games" | "matches" | "wins" | "gamesWon"
  > {
  /** How much the rating changed during the day, null when they didn't play */
  change: number | null;
}

/**
 * The players as they were at the end of a day, highest rating first, with
 * how much each rating changed during the day. `start` and `end` are the
 * bounds of the day in the viewer's time zone. Players who hadn't played yet
 * are left out. `players` are the summaries, highest rating first.
 */
export const getPadelPlayersOnDay = (
  players: PadelPlayerSummary[],
  start: Date,
  end: Date,
): PadelPlayerOnDay[] => {
  const from = start.getTime();
  const to = end.getTime();
  const list: (PadelPlayerOnDay & { order: number })[] = [];
  players.forEach((player, order) => {
    const day = { games: 0, matches: 0, wins: 0, gamesWon: 0 };
    let rating = player.rating;
    let startRating: number | null = null;
    for (const game of player.timeline) {
      const time = new Date(game.createdAt).getTime();
      if (time >= to) {
        // The rating before the next game is the rating at the end of the day
        rating = game.ratingBefore;
        break;
      }
      day.games++;
      day.matches += game.matches;
      day.wins += game.wins;
      if (game.wonGame) day.gamesWon++;
      if (time >= from && startRating === null) startRating = game.ratingBefore;
    }
    if (day.games === 0) return;
    list.push({
      key: player.key,
      name: player.name,
      rating,
      ...day,
      change: startRating === null ? null : rating - startRating,
      order,
    });
  });
  // Ties keep the order of the summaries, which is by unrounded rating
  list.sort((a, b) => b.rating - a.rating || a.order - b.order);
  return list.map(({ order, ...player }) => player);
};

/** When each game that changed a rating was played, oldest first */
export const getPadelGameTimes = (players: PadelPlayerSummary[]) => {
  const times: Record<string, string> = {};
  for (const player of players) {
    for (const game of player.timeline) times[game.gameId] = game.createdAt;
  }
  return Object.keys(times)
    .map((id) => new Date(times[id]))
    .sort((a, b) => a.getTime() - b.getTime());
};

/** Distinct calendar months (YYYY-MM) with games, oldest first */
export const getPadelGameMonths = (players: PadelPlayerSummary[]): string[] => {
  const months = new Set<string>();
  for (const player of players) {
    for (const game of player.timeline) {
      months.add(padelMonthKey(game.createdAt));
    }
  }
  return Array.from(months).sort();
};

/** How many games were played in the given month (YYYY-MM) */
export const countPadelGamesInMonth = (
  players: PadelPlayerSummary[],
  month: string,
) => {
  const games = new Set<string>();
  for (const player of players) {
    for (const game of player.timeline) {
      if (padelMonthKey(game.createdAt) === month) games.add(game.gameId);
    }
  }
  return games.size;
};

/**
 * Everyone who played in `month` (YYYY-MM), with their rating at the end of
 * the month, how much it changed during the month, and their stats for that
 * month only. Highest rating first.
 */
export const getPadelPlayersInMonth = (
  players: PadelPlayerSummary[],
  month: string,
): PadelPlayerOnDay[] => {
  const list: (PadelPlayerOnDay & { order: number })[] = [];
  players.forEach((player, order) => {
    const stats = { games: 0, matches: 0, wins: 0, gamesWon: 0 };
    let rating = player.rating;
    let startRating: number | null = null;
    for (const game of player.timeline) {
      const gameMonth = padelMonthKey(game.createdAt);
      if (gameMonth > month) {
        rating = game.ratingBefore;
        break;
      }
      if (gameMonth === month) {
        stats.games++;
        stats.matches += game.matches;
        stats.wins += game.wins;
        if (game.wonGame) stats.gamesWon++;
        if (startRating === null) startRating = game.ratingBefore;
      }
    }
    if (stats.games === 0) return;
    list.push({
      key: player.key,
      name: player.name,
      rating,
      ...stats,
      change: startRating === null ? null : rating - startRating,
      order,
    });
  });
  list.sort((a, b) => b.rating - a.rating || a.order - b.order);
  return list.map(({ order, ...player }) => player);
};

/**
 * The ratings in every match of a game, by match id, apart from those ended
 * early. Ratings carry over from game to game, so all the space's games are
 * needed.
 */
export const buildPadelMatchRatings = (
  games: PadelStatsGame[],
  gameId: string,
): Record<string, PadelMatchRating> => {
  const all: Record<string, PadelMatchRating> = {};
  collectPadelStats(games, all);
  const game = games.find((g) => g.id === gameId);
  const ratings: Record<string, PadelMatchRating> = {};
  for (const round of game?.rounds ?? []) {
    for (const match of round.matches) {
      if (match.id && all[match.id]) ratings[match.id] = all[match.id];
    }
  }
  return ratings;
};

/** A point on a player's rating graph */
export interface PadelRatingPoint {
  rating: number;
  /** The game that led to it, null for the start */
  game: PadelPlayerGame | null;
}

/**
 * The player's rating at the start and after each game, oldest first.
 * `history` is newest first.
 */
export const getPadelRatingPoints = (profile: {
  rating: number;
  history: PadelPlayerGame[];
}): PadelRatingPoint[] => {
  const games = profile.history.slice().reverse();
  if (games.length === 0) return [];
  return [
    { rating: games[0].ratingBefore, game: null },
    // The next game's rating before is what this one ended at, so the
    // rounding matches what's shown elsewhere
    ...games.map((game, index) => ({
      rating: games[index + 1]?.ratingBefore ?? profile.rating,
      game,
    })),
  ];
};

const byMatches = (a: PadelPlayerRelation, b: PadelPlayerRelation) =>
  b.matches - a.matches || a.name.localeCompare(b.name);

/**
 * The minimum matches needed for a relation to be a highlight: `preferred`
 * once the player has at least 4 people meeting it in this role, otherwise
 * the fallback minimum of 2.
 */
const highlightThreshold = (
  relations: PadelPlayerRelation[],
  preferred: number,
) => {
  const qualifying = relations.filter(
    (relation) => relation.matches >= preferred,
  ).length;
  return qualifying >= MIN_QUALIFYING_HIGHLIGHT_PLAYERS
    ? preferred
    : MIN_HIGHLIGHT_MATCHES;
};

/** The relation with the highest (or lowest) share of the points */
const pickHighlight = (
  relations: PadelPlayerRelation[],
  direction: 1 | -1,
  minMatches: number,
): PadelPlayerRelation | null => {
  let best: PadelPlayerRelation | null = null;
  for (const relation of relations) {
    if (relation.matches < minMatches) continue;
    const difference = best
      ? direction * (padelPointShare(relation) - padelPointShare(best))
      : 1;
    if (
      difference > 0 ||
      (difference === 0 && best && relation.matches > best.matches)
    ) {
      best = relation;
    }
  }
  return best;
};

const pickHighlights = (
  partners: PadelPlayerRelation[],
  opponents: PadelPlayerRelation[],
  preferredMinMatches: number,
) => {
  const partnerMin = highlightThreshold(partners, preferredMinMatches);
  const opponentMin = highlightThreshold(opponents, preferredMinMatches);
  let toughestOpponent = pickHighlight(opponents, -1, opponentMin);
  let favouriteOpponent = pickHighlight(opponents, 1, opponentMin);
  // With a single candidate, it is only one of the two
  if (toughestOpponent && toughestOpponent === favouriteOpponent) {
    if (padelPointShare(toughestOpponent) < 0.5) favouriteOpponent = null;
    else toughestOpponent = null;
  }
  return {
    bestPartner: pickHighlight(partners, 1, partnerMin),
    toughestOpponent,
    favouriteOpponent,
  };
};

export const buildPadelPlayerProfile = (
  games: PadelStatsGame[],
  key: string,
): PadelPlayerProfile | null => {
  const list = collectPadelStats(games);
  const index = list.findIndex((player) => player.key === padelPlayerKey(key));
  if (index === -1) return null;
  const player = list[index];
  const partners = Object.keys(player.partners)
    .map((k) => player.partners[k])
    .sort(byMatches);
  const opponents = Object.keys(player.opponents)
    .map((k) => player.opponents[k])
    .sort(byMatches);

  const highlights = pickHighlights(
    partners,
    opponents,
    ALL_TIME_HIGHLIGHT_MATCHES,
  );

  const months: PadelPlayerMonthStats[] = Object.keys(player.months)
    .sort()
    .reverse()
    .map((monthKey) => {
      const monthData = player.months[monthKey];
      const monthPlayers = list
        .filter((candidate) => candidate.months[monthKey])
        .sort(
          (a, b) =>
            Math.round(b.months[monthKey].ratingValue) -
              Math.round(a.months[monthKey].ratingValue) ||
            b.months[monthKey].ratingValue - a.months[monthKey].ratingValue ||
            a.name.localeCompare(b.name),
        );
      const monthPartners = Object.keys(monthData.partners)
        .map((k) => monthData.partners[k])
        .sort(byMatches);
      const monthOpponents = Object.keys(monthData.opponents)
        .map((k) => monthData.opponents[k])
        .sort(byMatches);
      const rating = Math.round(monthData.ratingValue);

      return {
        month: monthKey,
        rating,
        ratingChange: rating - monthData.ratingStart,
        ratingRank: monthPlayers.findIndex((p) => p.key === player.key) + 1,
        playerCount: monthPlayers.length,
        games: monthData.games,
        gamesWon: monthData.gamesWon,
        lastPlayedAt: monthData.lastPlayedAt,
        matches: monthData.matches,
        wins: monthData.wins,
        draws: monthData.draws,
        losses: monthData.losses,
        pointsWon: monthData.pointsWon,
        pointsLost: monthData.pointsLost,
        form: monthData.outcomes.slice(-10).reverse(),
        partners: monthPartners,
        opponents: monthOpponents,
        ...pickHighlights(
          monthPartners,
          monthOpponents,
          MONTHLY_HIGHLIGHT_MATCHES,
        ),
      };
    });

  return {
    ...toRecord(player),
    ratingRank: index + 1,
    playerCount: list.length,
    form: player.outcomes.slice(-10).reverse(),
    partners,
    opponents,
    ...highlights,
    history: player.history.slice().reverse(),
    months,
  };
};
