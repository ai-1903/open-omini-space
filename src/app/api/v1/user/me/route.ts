import { delegatedUserId } from "@/lib/api-v1/delegation";
import { ApiV1Error } from "@/lib/api-v1/protocol";
import { handleV1, requireScope } from "@/lib/api-v1/security";
import { getDelegatedUserProfile } from "@/lib/services/users";

export async function GET(request: Request) {
  return handleV1(request, "app", async (caller) => {
    requireScope(caller, "user:profile:read");
    if (!caller.appId) throw new ApiV1Error("AUTH_MISSING");
    const user = await getDelegatedUserProfile(await delegatedUserId(request, caller.appId));
    if (!user) throw new ApiV1Error("RESOURCE_NOT_FOUND");
    return user;
  });
}
