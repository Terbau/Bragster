import { prisma } from "@/prisma";
import { z } from "zod";
import { readJson, withMobileUser } from "../../_lib/handler";

const StopsSchema = z.object({
  stops: z
    .array(
      z.object({
        id: z.string().regex(/^NSR:StopPlace:\d+$/),
        name: z.string().trim().min(1).max(100),
      }),
    )
    // More than this doesn't fit on a watch
    .transform((stops) =>
      stops
        .filter(
          (stop, index) =>
            stops.findIndex((other) => other.id === stop.id) === index,
        )
        .slice(0, 8),
    ),
});

/** Replaces the pinned stops the user's watch shows. Body: `{ stops }` */
export const PUT = withMobileUser(async (request, { user }) => {
  const { stops } = StopsSchema.parse(await readJson(request));
  await prisma.$transaction([
    prisma.pinnedBusStop.deleteMany({ where: { userId: user.id } }),
    prisma.pinnedBusStop.createMany({
      data: stops.map((stop, position) => ({
        userId: user.id,
        stopId: stop.id,
        name: stop.name,
        position,
      })),
    }),
  ]);
  return { saved: stops.length };
});
