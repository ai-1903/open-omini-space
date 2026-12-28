import { managerHealth } from "@/lib/api-v1/manager";
import { ApiV1Error } from "@/lib/api-v1/protocol";
import { handleV1 } from "@/lib/api-v1/security";

export async function GET(request: Request) {
  return handleV1(request, "manager", async (caller) => {
    if (!caller.managerId) throw new ApiV1Error("AUTH_MISSING");
    return managerHealth(caller.managerId);
  });
}
