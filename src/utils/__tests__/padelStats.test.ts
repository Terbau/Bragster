import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type PadelStatsGame,
  buildPadelMatchRatings,
  buildPadelPlayerProfile,
  buildPadelPlayerSummaries,
  countPadelGamesInMonth,
  getPadelGameMonths,
  getPadelPlayersInMonth,
  getPadelRatingPoints,
  padelMonthKey,
} from "../padelStats";

interface MatchSpec {
  team1: [string, string];
  team2: [string, string];
  team1Score: number;
  team2Score: number;
}

const makeGame = (
  id: string,
  createdAt: string,
  matches: MatchSpec[],
): PadelStatsGame => {
  const names = Array.from(
    new Set(matches.flatMap((m) => [...m.team1, ...m.team2])),
  );
  const idByName = new Map(names.map((name, i) => [name, `${id}-p${i}`]));
  return {
    id,
    name: `Game ${id}`,
    format: "AMERICANO",
    plannedRounds: null,
    createdAt,
    players: names.map((name) => ({ id: idByName.get(name) as string, name })),
    rounds: [
      {
        id: `${id}-r1`,
        series: 1,
        matches: matches.map((m, i) => ({
          id: `${id}-m${i}`,
          team1: m.team1.map((n) => idByName.get(n) as string),
          team2: m.team2.map((n) => idByName.get(n) as string),
          team1Score: m.team1Score,
          team2Score: m.team2Score,
        })),
      },
    ],
  };
};

const repeatMatch = (count: number, spec: MatchSpec): MatchSpec[] =>
  Array.from({ length: count }, () => spec);

describe("padel highlight thresholds", () => {
  it("requires 15+ matches all-time once a player has at least 4 qualifying people in that role", () => {
    const matches: MatchSpec[] = [
      // 4 partners with >= 15 matches each (against filler opponents X & Y)
      ...repeatMatch(15, {
        team1: ["Alice", "P1"],
        team2: ["X", "Y"],
        team1Score: 10,
        team2Score: 6,
      }),
      ...repeatMatch(16, {
        team1: ["Alice", "P2"],
        team2: ["X", "Y"],
        team1Score: 12,
        team2Score: 4,
      }),
      ...repeatMatch(15, {
        team1: ["Alice", "P3"],
        team2: ["X", "Y"],
        team1Score: 9,
        team2Score: 7,
      }),
      ...repeatMatch(15, {
        team1: ["Alice", "P4"],
        team2: ["X", "Y"],
        team1Score: 8,
        team2Score: 8,
      }),
      // A 5th partner with only 3 matches, winning 16-0 every time
      ...repeatMatch(3, {
        team1: ["Alice", "Lucky"],
        team2: ["X", "Y"],
        team1Score: 16,
        team2Score: 0,
      }),
    ];

    const profile = buildPadelPlayerProfile(
      [makeGame("g1", "2026-10-01T12:00:00Z", matches)],
      "alice",
    );
    assert.ok(profile);
    // 4 partners meet >= 15, so Lucky (3 matches) is ignored and P2 wins
    assert.equal(profile.bestPartner?.name, "P2");
    assert.equal(profile.bestPartner?.matches, 16);
  });

  it("disregards the 15-match all-time rule when fewer than 4 people reach 15 matches", () => {
    const matches: MatchSpec[] = [
      // Only 3 partners reach 15 matches
      ...repeatMatch(15, {
        team1: ["Alice", "P1"],
        team2: ["X", "Y"],
        team1Score: 10,
        team2Score: 6,
      }),
      ...repeatMatch(16, {
        team1: ["Alice", "P2"],
        team2: ["X", "Y"],
        team1Score: 12,
        team2Score: 4,
      }),
      ...repeatMatch(15, {
        team1: ["Alice", "P3"],
        team2: ["X", "Y"],
        team1Score: 9,
        team2Score: 7,
      }),
      // 4th partner has only 14 matches (below 15), and Lucky has 3 matches
      ...repeatMatch(14, {
        team1: ["Alice", "P4"],
        team2: ["X", "Y"],
        team1Score: 8,
        team2Score: 8,
      }),
      ...repeatMatch(3, {
        team1: ["Alice", "Lucky"],
        team2: ["X", "Y"],
        team1Score: 16,
        team2Score: 0,
      }),
    ];

    const profile = buildPadelPlayerProfile(
      [makeGame("g1", "2026-10-01T12:00:00Z", matches)],
      "alice",
    );
    assert.ok(profile);
    // Only 3 partners have >= 15 matches, so the 15-match rule is disregarded
    assert.equal(profile.bestPartner?.name, "Lucky");
    assert.equal(profile.bestPartner?.matches, 3);
  });

  it("applies the opponent 15-match rule independently of partners", () => {
    const matches: MatchSpec[] = [
      // Alice always partners with P1 (so only 1 partner >= 15),
      // while facing 4 opponents 15+ times each and 1 opponent 3 times
      ...repeatMatch(15, {
        team1: ["Alice", "P1"],
        team2: ["O1", "O2"],
        team1Score: 6,
        team2Score: 10,
      }),
      ...repeatMatch(15, {
        team1: ["Alice", "P1"],
        team2: ["O3", "O4"],
        team1Score: 11,
        team2Score: 5,
      }),
      ...repeatMatch(1, {
        team1: ["Alice", "P1"],
        team2: ["O1", "O3"],
        team1Score: 4,
        team2Score: 12,
      }),
      // Short-sample opponents: Crusher beats Alice 16-0 (3x), Easy loses 0-16 (3x)
      ...repeatMatch(3, {
        team1: ["Alice", "P1"],
        team2: ["Crusher", "Crusher2"],
        team1Score: 0,
        team2Score: 16,
      }),
      ...repeatMatch(3, {
        team1: ["Alice", "P1"],
        team2: ["Easy", "Easy2"],
        team1Score: 16,
        team2Score: 0,
      }),
      // Partner Lucky with 3 matches
      ...repeatMatch(3, {
        team1: ["Alice", "Lucky"],
        team2: ["Easy", "Easy2"],
        team1Score: 16,
        team2Score: 0,
      }),
    ];

    const profile = buildPadelPlayerProfile(
      [makeGame("g1", "2026-10-01T12:00:00Z", matches)],
      "alice",
    );
    assert.ok(profile);
    // Opponents: O1 (16), O2 (15), O3 (16), O4 (15) => 4 qualifying opponents
    // Crusher & Easy (3 matches) are excluded!
    assert.equal(profile.toughestOpponent?.name, "O1");
    assert.equal(profile.favouriteOpponent?.name, "O4");
    // Partners: only P1 has >= 15 matches (< 4), so Lucky (3 matches) wins
    assert.equal(profile.bestPartner?.name, "Lucky");
  });
});

describe("monthly padel stats", () => {
  it("builds monthly stats with the 5-match highlight threshold and <4 fallback", () => {
    const octGame = makeGame("oct", "2026-10-15T18:00:00Z", [
      // 4 partners with 5+ matches in October
      ...repeatMatch(5, {
        team1: ["Alice", "P1"],
        team2: ["O1", "O2"],
        team1Score: 10,
        team2Score: 6,
      }),
      ...repeatMatch(5, {
        team1: ["Alice", "P2"],
        team2: ["O1", "O2"],
        team1Score: 12,
        team2Score: 4,
      }),
      ...repeatMatch(5, {
        team1: ["Alice", "P3"],
        team2: ["O3", "O4"],
        team1Score: 9,
        team2Score: 7,
      }),
      ...repeatMatch(5, {
        team1: ["Alice", "P4"],
        team2: ["O3", "O4"],
        team1Score: 7,
        team2Score: 9,
      }),
      // Short-sample partner & opponents in October (3 matches each)
      ...repeatMatch(3, {
        team1: ["Alice", "ShortP"],
        team2: ["ShortO1", "ShortO2"],
        team1Score: 16,
        team2Score: 0,
      }),
      ...repeatMatch(3, {
        team1: ["Alice", "P4"],
        team2: ["Nemesis", "Nemesis2"],
        team1Score: 0,
        team2Score: 16,
      }),
    ]);

    const novGame = makeGame("nov", "2026-11-10T18:00:00Z", [
      // Only 2 partners with 5+ matches in November -> falls back to 2+ matches
      ...repeatMatch(5, {
        team1: ["Alice", "P1"],
        team2: ["O1", "O2"],
        team1Score: 9,
        team2Score: 7,
      }),
      ...repeatMatch(5, {
        team1: ["Alice", "P2"],
        team2: ["O1", "O2"],
        team1Score: 8,
        team2Score: 8,
      }),
      ...repeatMatch(2, {
        team1: ["Alice", "ShortP"],
        team2: ["Nemesis", "O3"],
        team1Score: 15,
        team2Score: 1,
      }),
      ...repeatMatch(2, {
        team1: ["Alice", "P1"],
        team2: ["ToughNov", "O3"],
        team1Score: 2,
        team2Score: 14,
      }),
    ]);

    const games = [octGame, novGame];
    const profile = buildPadelPlayerProfile(games, "alice");
    assert.ok(profile);
    assert.deepEqual(
      profile.months.map((m) => m.month),
      ["2026-11", "2026-10"],
    );

    const [nov, oct] = profile.months;

    // October: 4 partners >= 5 matches (P1, P2, P3, P4) -> ShortP (3) excluded
    assert.equal(oct.bestPartner?.name, "P2");
    // October: 4 opponents >= 5 matches (O1, O2, O3, O4) -> Nemesis (3) excluded
    assert.equal(oct.toughestOpponent?.name, "O3");
    assert.equal(oct.games, 1);
    assert.equal(oct.matches, 26);

    // November: only 2 partners >= 5 -> rule disregarded, ShortP (2 matches) wins
    assert.equal(nov.bestPartner?.name, "ShortP");
    // November: only 2 opponents >= 5 (O1, O2) -> rule disregarded, ToughNov (2) is toughest
    assert.equal(nov.toughestOpponent?.name, "ToughNov");
    assert.equal(nov.games, 1);
    assert.equal(nov.matches, 14);

    // Rating continuity: October's end rating equals November's starting rating,
    // and November's end rating equals the overall rating
    const novHistory = profile.history.filter(
      (g) => padelMonthKey(g.createdAt) === "2026-11",
    );
    assert.equal(novHistory.length, 1);
    assert.equal(oct.rating, novHistory[0].ratingBefore);
    assert.equal(nov.rating, profile.rating);
    assert.equal(nov.ratingChange, nov.rating - novHistory[0].ratingBefore);

    const novPoints = getPadelRatingPoints({
      rating: nov.rating,
      history: novHistory,
    });
    assert.equal(novPoints.length, 2);
    assert.equal(novPoints[0].rating, oct.rating);
    assert.equal(novPoints[1].rating, nov.rating);
  });

  it("computes monthly players list summaries consistently", () => {
    const games = [
      makeGame("g1", "2026-10-05T18:00:00Z", [
        {
          team1: ["Alice", "Bob"],
          team2: ["Carol", "Dave"],
          team1Score: 12,
          team2Score: 4,
        },
        {
          team1: ["Alice", "Carol"],
          team2: ["Bob", "Dave"],
          team1Score: 10,
          team2Score: 6,
        },
      ]),
      makeGame("g2", "2026-11-05T18:00:00Z", [
        {
          team1: ["Alice", "Bob"],
          team2: ["Carol", "Eve"],
          team1Score: 6,
          team2Score: 10,
        },
      ]),
    ];

    const summaries = buildPadelPlayerSummaries(games);
    assert.deepEqual(getPadelGameMonths(summaries), ["2026-10", "2026-11"]);
    assert.equal(countPadelGamesInMonth(summaries, "2026-10"), 1);
    assert.equal(countPadelGamesInMonth(summaries, "2026-11"), 1);
    assert.equal(countPadelGamesInMonth(summaries, "2026-12"), 0);

    const octPlayers = getPadelPlayersInMonth(summaries, "2026-10");
    // Eve didn't play in October
    assert.equal(
      octPlayers.some((p) => p.key === "eve"),
      false,
    );
    assert.equal(octPlayers.length, 4);

    const novPlayers = getPadelPlayersInMonth(summaries, "2026-11");
    // Dave didn't play in November
    assert.equal(
      novPlayers.some((p) => p.key === "dave"),
      false,
    );
    assert.equal(novPlayers.length, 4);

    // Alice's monthly stats in Players list match her Profile's monthly stats
    const aliceProfile = buildPadelPlayerProfile(games, "alice");
    assert.ok(aliceProfile);
    const aliceOctList = octPlayers.find((p) => p.key === "alice");
    const aliceNovList = novPlayers.find((p) => p.key === "alice");
    const [aliceNovProfile, aliceOctProfile] = aliceProfile.months;
    assert.equal(aliceOctList?.rating, aliceOctProfile.rating);
    assert.equal(aliceOctList?.change, aliceOctProfile.ratingChange);
    assert.equal(aliceOctList?.matches, aliceOctProfile.matches);
    assert.equal(aliceOctList?.wins, aliceOctProfile.wins);
    assert.equal(aliceNovList?.rating, aliceNovProfile.rating);
    assert.equal(aliceNovList?.change, aliceNovProfile.ratingChange);
    assert.equal(aliceNovList?.matches, aliceNovProfile.matches);
    assert.equal(aliceNovList?.wins, aliceNovProfile.wins);
  });
});

describe("softenSkillGaps option", () => {
  const makeRatedGame = ({
    softenSkillGaps,
    format = "ELO_AMERICANO",
    score1 = 4,
    score2 = 12,
    initialRatings = { Strong: 1200, Weak: 800, MidA: 1000, MidB: 1000 },
  }: {
    softenSkillGaps?: boolean;
    format?: PadelStatsGame["format"];
    score1?: number | null;
    score2?: number | null;
    initialRatings?: Record<string, number>;
  }): PadelStatsGame => ({
    id: "gap-game",
    name: "Gap test",
    format,
    plannedRounds: null,
    softenSkillGaps,
    createdAt: "2026-12-10T18:00:00Z",
    players: Object.entries(initialRatings).map(([name, initialRating]) => ({
      id: name,
      name,
      initialRating,
    })),
    rounds: [
      {
        id: "r1",
        series: 1,
        matches: [
          {
            id: "m1",
            team1: ["Strong", "Weak"],
            team2: ["MidA", "MidB"],
            team1Score: score1,
            team2Score: score2,
          },
        ],
      },
    ],
  });

  it("leaves standard games untouched when softenSkillGaps is false or omitted", () => {
    const omitted = buildPadelMatchRatings([makeRatedGame({})], "gap-game");
    const explicitFalse = buildPadelMatchRatings(
      [makeRatedGame({ softenSkillGaps: false })],
      "gap-game",
    );
    assert.deepEqual(omitted, explicitFalse);
    // 1200+800 avg = 1000 vs 1000+1000 avg = 1000; 4-12 => 64 * (0.25 - 0.5) = -16
    assert.equal(omitted.m1.team1Rating, 1000);
    assert.equal(omitted.m1.team2Rating, 1000);
    assert.equal(omitted.m1.players.Strong.change, -16);
    assert.equal(omitted.m1.players.MidA.change, 16);
  });

  it("applies 65/35 weakest-link team rating and gap-dampened stakes when enabled", () => {
    const ratings = buildPadelMatchRatings(
      [makeRatedGame({ softenSkillGaps: true, score1: 4, score2: 12 })],
      "gap-game",
    );
    // 0.35 * 1200 + 0.65 * 800 = 940 vs 1000
    assert.equal(ratings.m1.team1Rating, 940);
    assert.equal(ratings.m1.team2Rating, 1000);
    // Gap = 400 => stakes = 1 / (1 + (400/200)^2) = 0.2
    // Expected share at -60 is ~0.4569; 0.2 * 64 * (0.25 - 0.4569) = -2.65 => -3
    assert.equal(ratings.m1.players.Strong.change, -3);
    assert.equal(ratings.m1.players.Weak.change, -3);
    assert.equal(ratings.m1.players.MidA.change, 3);
    assert.equal(ratings.m1.players.MidB.change, 3);

    // Upcoming match also reports the 65/35 weakest-link team rating
    const upcoming = buildPadelMatchRatings(
      [makeRatedGame({ softenSkillGaps: true, score1: null, score2: null })],
      "gap-game",
    );
    assert.equal(upcoming.m1.team1Rating, 940);
    assert.equal(upcoming.m1.team2Rating, 1000);
  });

  it("keeps equal-rated teams at full stakes and rewards an 8-8 draw for the mixed pair", () => {
    const evenGame = makeRatedGame({
      softenSkillGaps: true,
      initialRatings: { Strong: 1000, Weak: 1000, MidA: 1000, MidB: 1000 },
      score1: 4,
      score2: 12,
    });
    const evenRatings = buildPadelMatchRatings([evenGame], "gap-game");
    assert.equal(evenRatings.m1.players.Strong.change, -16);

    const drawRatings = buildPadelMatchRatings(
      [makeRatedGame({ softenSkillGaps: true, score1: 8, score2: 8 })],
      "gap-game",
    );
    // 0.2 * 64 * (0.5 - 0.4569) = +0.55 => +1
    assert.equal(drawRatings.m1.players.Strong.change, 1);
    assert.equal(drawRatings.m1.players.MidA.change, -1);
  });

  it("also applies gap dampening on Win ELO formats", () => {
    const winStandard = buildPadelMatchRatings(
      [
        makeRatedGame({
          softenSkillGaps: false,
          format: "WIN_ELO_AMERICANO",
          score1: 4,
          score2: 12,
        }),
      ],
      "gap-game",
    );
    const winSoft = buildPadelMatchRatings(
      [
        makeRatedGame({
          softenSkillGaps: true,
          format: "WIN_ELO_AMERICANO",
          score1: 4,
          score2: 12,
        }),
      ],
      "gap-game",
    );
    assert.equal(winStandard.m1.players.Strong.change, -10);
    // Dampened 5x (gap 400) and ~36.5% expected win chance => 0.2 * 20 * -0.365 = -1.46 => -1
    assert.equal(winSoft.m1.players.Strong.change, -1);
    assert.equal(winSoft.m1.players.MidA.change, 1);
  });
});
