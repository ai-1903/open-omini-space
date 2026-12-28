import { jsonBody } from "@/lib/api-v1/body";
import { registrySyncSchema, syncRegistry } from "@/lib/api-v1/manager";
import { ApiV1Error } from "@/lib/api-v1/protocol";
import { handleV1 } from "@/lib/api-v1/security";

export async function POST(request: Request) {
  return handleV1(request, "manager", async (caller, body) => {
    if (!caller.managerId) throw new ApiV1Error("AUTH_MISSING");
    return syncRegistry(caller.managerId, jsonBody(request, body, registrySyncSchema));
  });
}
