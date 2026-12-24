import { getLinkedWatches, linkWatch } from "@/lib/watch";
import { z } from "zod";
import { ApiError, readJson, withMobileUser } from "../_lib/handler";

const LinkSchema = z.object({ code: z.string().regex(/^\d{6}$/) });

/** The user's linked watches */
export const GET = withMobileUser(async (_request, { user }) =>
  getLinkedWatches(user.id),
);

/** Links the watch showing the code. Body: `{ code }` */
export const POST = withMobileUser(async (request, { user }) => {
  const { code } = LinkSchema.parse(await readJson(request));
  if (!(await linkWatch(user.id, code))) {
    throw new ApiError(
      404,
      "No watch is showing that code. Check it, or get a new one on the watch.",
    );
  }
  return getLinkedWatches(user.id);
});
