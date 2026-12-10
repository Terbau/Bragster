import { Prisma } from "@/lib/generated/prisma";
import {
  MAX_PADEL_COURT_NAME_LENGTH,
  MAX_PADEL_PLAYERS,
  MAX_PADEL_POINTS,
  MAX_PADEL_RATING,
  MAX_PADEL_ROUNDS,
  MIN_PADEL_PLAYERS,
  MIN_PADEL_POINTS,
  MIN_PADEL_RATING,
  MIN_PADEL_ROUNDS,
  isMexicanoPadelFormat,
  maxPadelCourts,
  padelExtraSitOuts,
} from "@/utils/padel";
import { z } from "zod";

export const padelGameInclude = Prisma.validator<Prisma.PadelGameInclude>()({
  players: { orderBy: { position: "asc" } },
  rounds: {
    orderBy: { position: "asc" },
    include: { matches: { orderBy: { court: "asc" } } },
  },
});

export type PadelGameWithRounds = Prisma.PadelGameGetPayload<{
  include: typeof padelGameInclude;
}>;

export type PadelRoundWithMatches = PadelGameWithRounds["rounds"][number];

export const PadelPlayerNameSchema = z.string().trim().min(1).max(30);
const PadelGameNameSchema = z.string().trim().min(1).max(60);
const PadelPlannedRoundsSchema = z
  .number()
  .int()
  .min(MIN_PADEL_ROUNDS)
  .max(MAX_PADEL_ROUNDS);
/** Empty names use the default "Court 1", "Court 2", ... */
const PadelCourtNamesSchema = z
  .array(z.string().trim().max(MAX_PADEL_COURT_NAME_LENGTH))
  .transform((names) => {
    const result = names.slice();
    // Trailing empty names aren't stored
    while (result.length > 0 && !result[result.length - 1]) result.pop();
    return result;
  });

const hasDuplicateNames = (names: string[]) => {
  const lower = names.map((name) => name.toLowerCase());
  return new Set(lower).size !== lower.length;
};

export const CreatePadelGameSchema = z
  .object({
    name: PadelGameNameSchema,
    format: z
      .enum([
        "AMERICANO",
        "ELO_AMERICANO",
        "ELO_MEXICANO",
        "WIN_ELO_AMERICANO",
        "WIN_ELO_MEXICANO",
        "MEXICANO",
      ])
      .default("AMERICANO"),
    playerNames: z
      .array(PadelPlayerNameSchema)
      .min(MIN_PADEL_PLAYERS, `Add at least ${MIN_PADEL_PLAYERS} players`)
      .max(MAX_PADEL_PLAYERS, `At most ${MAX_PADEL_PLAYERS} players can play`),
    courts: z.number().int().min(1),
    courtNames: PadelCourtNamesSchema.default([]),
    pointsPerMatch: z
      .number()
      .int()
      .min(MIN_PADEL_POINTS)
      .max(MAX_PADEL_POINTS),
    /** Whether results from this game change the players' ratings */
    trackRatings: z.boolean().default(true),
    /** Whether team ratings use 65/35 weakest-link weighting and gap-dampened stakes */
    softenSkillGaps: z.boolean().default(false),
    /**
     * Where new players' ratings start, by `padelPlayerKey`. Players who have
     * played before keep their rating.
     */
    initialRatings: z
      .record(
        z.string(),
        z.number().int().min(MIN_PADEL_RATING).max(MAX_PADEL_RATING),
      )
      .default({}),
    /** Mexicano only */
    plannedRounds: PadelPlannedRoundsSchema.optional(),
    /**
     * Names of the players who sit out the extra round, when not everyone can
     * sit out equally often (see `padelExtraSitOuts`). The rest are random.
     */
    sitOutMore: z.array(PadelPlayerNameSchema).default([]),
  })
  .superRefine((game, ctx) => {
    if (hasDuplicateNames(game.playerNames)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Two players have the same name",
        path: ["playerNames"],
      });
    }
    if (game.courts > maxPadelCourts(game.playerNames.length)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Too many courts for the number of players",
        path: ["courts"],
      });
    }
    if (game.courtNames.length > game.courts) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "There are more court names than courts",
        path: ["courtNames"],
      });
    }
    if (
      isMexicanoPadelFormat(game.format) &&
      game.plannedRounds === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Choose the number of rounds",
        path: ["plannedRounds"],
      });
    }
    const names = game.playerNames.map((name) => name.toLowerCase());
    if (Object.keys(game.initialRatings).some((key) => !names.includes(key))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Choose starting ratings for the players",
        path: ["initialRatings"],
      });
    }
    const sitOutMore = game.sitOutMore.map((name) => name.toLowerCase());
    const extra = padelExtraSitOuts(
      game.format,
      game.playerNames.length,
      game.courts,
      game.plannedRounds ?? 0,
    );
    if (
      sitOutMore.some((name) => !names.includes(name)) ||
      new Set(sitOutMore).size !== sitOutMore.length
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Choose who sits out more among the players",
        path: ["sitOutMore"],
      });
    } else if (sitOutMore.length > extra) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          extra === 0
            ? "Everyone sits out equally often"
            : `Only ${extra} ${extra === 1 ? "player sits" : "players sit"} out more`,
        path: ["sitOutMore"],
      });
    }
  });

export type CreatePadelGameInput = z.input<typeof CreatePadelGameSchema>;

/** `null` scores clear the result */
export const PadelMatchScoreSchema = z
  .object({
    team1Score: z.number().int().min(0).nullable(),
    team2Score: z.number().int().min(0).nullable(),
  })
  .refine(
    (score) => (score.team1Score === null) === (score.team2Score === null),
    "Enter the score of both teams",
  );

export const ReorderPadelRoundsSchema = z.object({
  roundIds: z.array(z.string()).min(1),
});

/** Every field is optional, only the ones given are changed */
export const UpdatePadelGameSchema = z
  .object({
    name: PadelGameNameSchema.optional(),
    /** New names for players, by id */
    players: z
      .array(z.object({ id: z.string(), name: PadelPlayerNameSchema }))
      .optional(),
    courtNames: PadelCourtNamesSchema.optional(),
    /** Mexicano only */
    plannedRounds: PadelPlannedRoundsSchema.optional(),
  })
  .superRefine((input, ctx) => {
    if (input.players && hasDuplicateNames(input.players.map((p) => p.name))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Two players have the same name",
        path: ["players"],
      });
    }
  });

export type UpdatePadelGameInput = z.input<typeof UpdatePadelGameSchema>;

export const PadelSpaceSchema = z.object({
  name: z.string().trim().min(1, "Give the space a name").max(60),
});

/** Links a player's name in a space to a user */
export const LinkPadelPlayerSchema = z.object({
  name: PadelPlayerNameSchema,
  userId: z.string().min(1),
});
