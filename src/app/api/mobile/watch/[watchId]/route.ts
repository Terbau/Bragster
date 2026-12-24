import { getLinkedWatches, unlinkWatch } from "@/lib/watch";
import { withMobileUser } from "../../_lib/handler";

/** Signs the watch out */
export const DELETE = withMobileUser<{ watchId: string }>(
  async (_request, { user, params }) => {
    await unlinkWatch(user.id, params.watchId);
    return getLinkedWatches(user.id);
  },
);
