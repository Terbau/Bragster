import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toWatchStops } from "../../lib/watchDepartures";
import { buildWatchPadelGame } from "../watchPadel";

type Score = [number, number] | null;

/** Players are "a" to "f", with the same id as name */
const match = (
  id: string,
  court: number,
  teams: string,
  score: Score = null,
) => ({
  id,
  court,
  team1: [teams[0], teams[1]],
  team2: [teams[2], teams[3]],
  team1Score: score?.[0] ?? null,
  team2Score: score?.[1] ?? null,
  isSkipped: false,
});

const game = (
  players: string,
  rounds: ReturnType<typeof match>[][],
  overrides = {},
) => ({
  id: "game",
  name: "Thursday",
  format: "AMERICANO" as const,
  plannedRounds: null,
  pointsPerMatch: 24,
  courtNames: [],
  players: players.split("").map((id) => ({ id, name: id.toUpperCase() })),
  rounds: rounds.map((matches, index) => ({
    id: `round-${index}`,
    series: 1,
    matches,
  })),
  ...overrides,
});

const ids = (result: { matches: { id: string }[] }) =>
  result.matches.map((item) => item.id);

describe("buildWatchPadelGame", () => {
  it("puts your own team at the bottom, whichever team it is", () => {
    const rounds = [[match("m1", 1, "abcd")], [match("m2", 1, "bcad")]];
    const [first, second] = buildWatchPadelGame(
      game("abcd", rounds),
      "a",
      true,
    ).matches;
    assert.deepEqual(first.bottom, ["A", "B"]);
    assert.equal(first.bottomIsTeam1, true);
    assert.deepEqual(second.bottom, ["A", "D"]);
    assert.deepEqual(second.top, ["B", "C"]);
    assert.equal(second.bottomIsTeam1, false);
    assert.equal(second.round, "Round 2/2");
  });

  it("shows the others' match first to someone who rests", () => {
    const result = buildWatchPadelGame(
      game("abcde", [[match("m1", 1, "abcd")], [match("m2", 1, "ebcd")]]),
      "e",
      true,
    );
    assert.equal(result.sittingOut, true);
    assert.deepEqual(ids(result), ["m1", "m2"]);
    assert.equal(result.matches[0].mine, false);
  });

  it("includes later rounds you rest in, to score them without a connection", () => {
    const result = buildWatchPadelGame(
      game("abcde", [
        [match("m1", 1, "abcd")],
        [match("m2", 1, "ebcd")],
        [match("m3", 1, "aebc")],
      ]),
      "a",
      true,
    );
    assert.equal(result.sittingOut, false);
    assert.deepEqual(ids(result), ["m1", "m2", "m3"]);
  });

  it("goes on to your next match while another court is still playing", () => {
    const result = buildWatchPadelGame(
      game("abcdefgh", [
        [match("m1", 1, "abcd", [14, 10]), match("m2", 2, "efgh")],
        [match("m3", 1, "aecg"), match("m4", 2, "bfdh")],
      ]),
      "a",
      true,
    );
    assert.equal(result.sittingOut, false);
    assert.deepEqual(ids(result), ["m3", "m2"]);
  });

  it("shows the round being played when it isn't known who you are", () => {
    const result = buildWatchPadelGame(
      game("abcdefgh", [
        [match("m1", 1, "abcd"), match("m2", 2, "efgh")],
        [match("m3", 1, "aecg"), match("m4", 2, "bfdh")],
      ]),
      null,
      true,
    );
    assert.deepEqual(ids(result), ["m1", "m2"]);
    assert.equal(result.sittingOut, false);
    assert.equal(result.matches[0].mine, false);
  });

  it("waits while a Mexicano round isn't drawn yet", () => {
    const result = buildWatchPadelGame(
      game("abcd", [[match("m1", 1, "abcd", [12, 12])]], {
        format: "MEXICANO",
        plannedRounds: 3,
      }),
      "a",
      true,
    );
    assert.deepEqual(result.matches, []);
    assert.equal(result.finished, null);
  });

  it("gives every court of the rounds around the current one", () => {
    const rounds = [
      [match("m1", 1, "abcd", [10, 14]), match("m2", 2, "efgh", [12, 12])],
      [match("m3", 1, "acbd", [14, 10]), match("m4", 2, "egfh", [20, 4])],
      [match("m5", 1, "bdca", [15, 9]), match("m6", 2, "ehfg")],
      [match("m7", 1, "aebf"), match("m8", 2, "cgdh")],
    ];
    const result = buildWatchPadelGame(game("abcdefgh", rounds), "a", true);
    assert.deepEqual(
      result.rounds.map((round) => [round.name, ids(round)]),
      [
        ["Round 1/4", ["m1", "m2"]],
        ["Round 2/4", ["m3", "m4"]],
        ["Round 3/4", ["m5", "m6"]],
        ["Round 4/4", ["m7", "m8"]],
      ],
    );
    // You're in team 2, so the score is turned around like the teams are
    const [mine, others] = result.rounds[2].matches;
    assert.deepEqual(mine.bottom, ["C", "A"]);
    assert.deepEqual(mine.score, [15, 9]);
    assert.equal(others.score, null);
    assert.equal(others.mine, false);
    assert.equal(mine.rating, null);
    assert.equal(mine.change, null);
  });

  it("tells how the ratings changed, turned like the teams", () => {
    const rating = (team1: number, team2: number, change: number) => ({
      team1Rating: team1,
      team2Rating: team2,
      players: Object.fromEntries(
        "abcd".split("").map((id) => [
          id,
          // "b" and "c" are team 1 in both matches
          { before: 1000, change: "bc".includes(id) ? change : -change },
        ]),
      ),
    });
    const [played, next] = buildWatchPadelGame(
      game("abcd", [
        [match("m1", 1, "bcad", [18, 6])],
        [match("m2", 1, "bcad")],
      ]),
      "a",
      true,
      { m1: rating(1010, 990, 14), m2: rating(1024, 976, 0) },
    ).rounds.map((round) => round.matches[0]);
    assert.deepEqual(played.top, ["B", "C"]);
    assert.deepEqual(played.rating, [1010, 990]);
    assert.deepEqual(played.change, [14, -14]);
    assert.deepEqual(next.rating, [1024, 976]);
    assert.equal(next.change, null);
  });

  it("tells who rests, and which matches were ended early", () => {
    const skipped = { ...match("m1", 1, "abcd"), isSkipped: true };
    const { rounds } = buildWatchPadelGame(
      game("abcde", [[skipped], [match("m2", 1, "ebcd")]]),
      null,
      true,
    );
    assert.equal(rounds[0].matches[0].skipped, true);
    assert.equal(rounds[0].matches[0].score, null);
    assert.deepEqual(
      rounds.map((round) => round.rests),
      [["E"], ["A"]],
    );
  });

  it("leaves out rounds when there are too many, but not the closest", () => {
    const names = (played: number, courts: number, total: number) => {
      const rounds = Array.from({ length: total }, (_, round) =>
        Array.from({ length: courts }, (_, court) =>
          match(
            `${round}-${court}`,
            court + 1,
            "abcd",
            round < played ? [12, 12] : null,
          ),
        ),
      );
      return buildWatchPadelGame(game("abcd", rounds), null, true).rounds.map(
        (round) => Number(round.name.match(/\d+/)?.[0]),
      );
    };
    assert.deepEqual(
      names(10, 1, 30),
      [3, 4, 5, 6, 7, 8, 9, 10].concat([11, 12, 13, 14, 15, 16, 17, 18]),
    );
    assert.deepEqual(names(6, 2, 7), [1, 2, 3, 4, 5, 6, 7]);
    assert.deepEqual(names(5, 6, 11), [5, 6, 7]);
    assert.deepEqual(names(11, 6, 11), [9, 10, 11]);
  });

  it("keeps the last rounds when the game is over", () => {
    const { rounds } = buildWatchPadelGame(
      game("abcd", [
        [match("m1", 1, "abcd", [20, 4])],
        [match("m2", 1, "acbd", [18, 6])],
      ]),
      "c",
      true,
    );
    assert.deepEqual(rounds.map(ids), [["m1"], ["m2"]]);
  });

  it("tells who won, and where you ended up", () => {
    const result = buildWatchPadelGame(
      game("abcd", [
        [match("m1", 1, "abcd", [20, 4])],
        [match("m2", 1, "acbd", [18, 6])],
      ]),
      "c",
      false,
    );
    assert.deepEqual(result.finished, { winner: "A", points: 38, rank: 3 });
    assert.equal(result.canScore, false);
  });
});

describe("toWatchStops", () => {
  it("keeps the order, and drops cancelled buses", () => {
    const call = (line: string, cancellation = false) => ({
      realtime: true,
      cancellation,
      expectedDepartureTime: "2026-12-24T14:32:10+01:00",
      stopPositionInPattern: 0,
      destinationDisplay: { frontText: "Lohove via sentrum" },
      quay: { publicCode: "P1" },
      serviceJourney: {
        // From Hallset to Prinsens gate
        journeyPattern: {
          quays: [
            { latitude: 63.394, longitude: 10.368 },
            { latitude: 63.431, longitude: 10.392 },
          ],
        },
        line: {
          id: `ATB:Line:2_${line}`,
          publicCode: line,
          transportMode: "bus",
          transportSubmode: "localBus",
          presentation: { colour: null },
        },
      },
    });
    const stops = toWatchStops(
      [
        { stopId: "NSR:StopPlace:2", name: "Home" },
        { stopId: "NSR:StopPlace:1", name: "Gone" },
      ],
      [
        null,
        {
          id: "NSR:StopPlace:2",
          name: "Home stop",
          latitude: 63.4,
          longitude: 10.4,
          quays: [{ id: "1" }, { id: "2" }],
          estimatedCalls: [call("3"), call("5", true)],
        },
      ],
    );
    assert.deepEqual(stops[0].departures, [
      {
        line: "3",
        to: "Lohove",
        at: 1798119130,
        live: true,
        platform: "P1",
        sentrum: "to",
        bg: 0xa9d22d,
        fg: 0,
      },
    ]);
    assert.deepEqual(stops[1], {
      id: "NSR:StopPlace:1",
      name: "Gone",
      lat: null,
      lon: null,
      departures: [],
    });
  });
});
