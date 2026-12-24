import { toErrorResponse } from "@/app/api/mobile/_lib/handler";
import { findWatch, startWatchPairing } from "@/lib/watch";
import { type NextRequest, NextResponse } from "next/server";

/** Gives a new watch its token, and the code to show until it's linked */
export async function POST() {
  try {
    const pairing = await startWatchPairing();
    return pairing
      ? NextResponse.json(pairing)
      : NextResponse.json({ error: "Try again later" }, { status: 429 });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/** Whether the code has been entered. 401 once it has expired. */
export async function GET(request: NextRequest) {
  try {
    const watch = await findWatch(request.headers.get("authorization"));
    return watch
      ? NextResponse.json({ linked: watch.userId !== null })
      : NextResponse.json({ error: "Unknown watch" }, { status: 401 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
