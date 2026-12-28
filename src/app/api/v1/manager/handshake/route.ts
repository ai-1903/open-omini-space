import { jsonBody } from "@/lib/api-v1/body";
import { handshakeSchema, pairManager } from "@/lib/api-v1/manager";
import { handleV1 } from "@/lib/api-v1/security";

export async function POST(request: Request) {
  return handleV1(request, "pairing", async (_, body) => pairManager(jsonBody(request, body, handshakeSchema)));
}
