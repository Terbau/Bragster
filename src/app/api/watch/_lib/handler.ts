import { toErrorResponse } from "@/app/api/mobile/_lib/handler";
import { findWatch } from "@/lib/watch";
import { type NextRequest, NextResponse } from "next/server";

type Handler = (
  request: NextRequest,
  context: { userId: string },
) => Promise<unknown>;

/**
 * Wraps a route for the watch. Its token only works for these routes, not for
 * the rest of the API. A watch that isn't linked gets a 401, and then shows a
 * new code.
 */
export const withWatchUser =
  (handler: Handler) => async (request: NextRequest) => {
    try {
      const watch = await findWatch(request.headers.get("authorization"));
      if (!watch?.userId) {
        return NextResponse.json({ error: "Not linked" }, { status: 401 });
      }
      const result = await handler(request, { userId: watch.userId });
      return result instanceof Response ? result : NextResponse.json(result);
    } catch (error) {
      return toErrorResponse(error);
    }
  };
