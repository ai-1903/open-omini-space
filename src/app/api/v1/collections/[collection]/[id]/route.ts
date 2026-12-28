import { z } from "zod";

import { ApiV1Error } from "@/lib/api-v1/protocol";
import { handleV1, requireScope } from "@/lib/api-v1/security";
import { v1Collections } from "@/lib/data/api-v1";

function isCollection(name: string): name is keyof typeof v1Collections {
  return Object.hasOwn(v1Collections, name);
}

export async function GET(request: Request, context: RouteContext<"/api/v1/collections/[collection]/[id]">) {
  return handleV1(request, "app", async (caller) => {
    const { collection, id } = await context.params;
    if (!isCollection(collection)) throw new ApiV1Error("RESOURCE_NOT_FOUND");
    requireScope(caller, `collections:${collection}:read`);
    if (!z.uuid().safeParse(id).success) throw new ApiV1Error("RESOURCE_NOT_FOUND");

    const item = await v1Collections[collection].item(id);
    if (!item) throw new ApiV1Error("RESOURCE_NOT_FOUND");
    return item;
  });
}
