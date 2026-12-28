import { z } from "zod";

import { validated } from "@/lib/api-v1/body";
import { ApiV1Error } from "@/lib/api-v1/protocol";
import { handleV1, requireScope } from "@/lib/api-v1/security";
import { packV1Cursor, v1Collections, v1Cursor } from "@/lib/data/api-v1";

const querySchema = z.strictObject({
  limit: z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number).pipe(z.number().max(100)).optional(),
  cursor: z.string().max(2048).regex(/^[a-zA-Z0-9_-]+$/).optional(),
});

function isCollection(name: string): name is keyof typeof v1Collections {
  return Object.hasOwn(v1Collections, name);
}

export async function GET(request: Request, context: RouteContext<"/api/v1/collections/[collection]">) {
  return handleV1(request, "app", async (caller) => {
    const { collection } = await context.params;
    if (!isCollection(collection)) throw new ApiV1Error("RESOURCE_NOT_FOUND");
    requireScope(caller, `collections:${collection}:read`);

    const parameters = [...new URL(request.url).searchParams];
    if (parameters.length !== new Set(parameters.map(([name]) => name)).size) throw new ApiV1Error("SCHEMA_VALIDATION_FAILED");
    const query = validated(querySchema, Object.fromEntries(parameters));
    const cursor = query.cursor ? v1Cursor(query.cursor, collection) : undefined;
    if (cursor === null) throw new ApiV1Error("SCHEMA_VALIDATION_FAILED", { cursor: ["游标无效。"] });

    const page = await v1Collections[collection].page({ limit: query.limit, cursor });
    return { items: page.items, nextCursor: packV1Cursor(collection, page.nextCursor) };
  });
}
