import { createHash, randomBytes, randomInt } from "node:crypto";
import { prisma } from "@/prisma";

// Sign in for the Garmin app in garmin/. A watch has no keyboard, so it gets a
// token of its own and shows a code, which the user enters in the phone app
// where they're already signed in. Until then the token can't do anything.
// Unlinking the watch deletes it, and the token stops working right away.

const CODE_TTL_MS = 10 * 60 * 1000;
/** Codes are given out without signing in, so there's a limit */
const MAX_WAITING = 200;
const SEEN_EVERY_MS = 60 * 60 * 1000;

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** Null when too many watches are waiting to be linked */
export const startWatchPairing = async () => {
  await prisma.watch.deleteMany({
    where: { userId: null, codeExpiresAt: { lt: new Date() } },
  });
  if ((await prisma.watch.count({ where: { userId: null } })) >= MAX_WAITING) {
    return null;
  }

  const token = randomBytes(32).toString("base64url");
  // Another watch can be showing the same code, however unlikely
  for (let attempt = 0; ; attempt++) {
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    const isTaken = await prisma.watch.findUnique({ where: { code } });
    if (isTaken && attempt < 5) continue;
    await prisma.watch.create({
      data: {
        tokenHash: hashToken(token),
        code,
        codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    return { token, code };
  }
};

/** The watch with this token, null when it's unknown or was unlinked */
export const findWatch = async (authorization: string | null) => {
  if (!authorization?.startsWith("Bearer ")) return null;
  const watch = await prisma.watch.findUnique({
    where: { tokenHash: hashToken(authorization.slice(7)) },
  });
  if (!watch) return null;
  if (
    watch.userId === null &&
    watch.codeExpiresAt !== null &&
    watch.codeExpiresAt < new Date()
  ) {
    return null;
  }
  if (
    watch.userId !== null &&
    Date.now() - (watch.lastSeenAt?.getTime() ?? 0) > SEEN_EVERY_MS
  ) {
    await prisma.watch.updateMany({
      where: { id: watch.id },
      data: { lastSeenAt: new Date() },
    });
  }
  return watch;
};

/** Links the watch showing `code`. False when no watch is. */
export const linkWatch = async (userId: string, code: string) => {
  // Only one of two users entering the same code gets the watch
  const { count } = await prisma.watch.updateMany({
    where: { code, userId: null, codeExpiresAt: { gte: new Date() } },
    data: {
      userId,
      code: null,
      codeExpiresAt: null,
      linkedAt: new Date(),
    },
  });
  return count > 0;
};

export const getLinkedWatches = (userId: string) =>
  prisma.watch.findMany({
    where: { userId },
    select: { id: true, linkedAt: true, lastSeenAt: true },
    orderBy: { linkedAt: "asc" },
  });

export const unlinkWatch = async (userId: string, watchId: string) => {
  await prisma.watch.deleteMany({ where: { id: watchId, userId } });
  if ((await prisma.watch.count({ where: { userId } })) === 0) {
    await prisma.watchTrip.deleteMany({ where: { userId } });
  }
};
