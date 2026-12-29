import { z } from "zod";
import { appIdSchema } from "./runtime-contract";

const capability = z.string().regex(/^[A-Za-z][A-Za-z0-9._-]{0,95}$/);
export const edge = z.strictObject({ targetAppId: appIdSchema, capability });
export const declaration = z.strictObject({
  exports: z.array(capability).max(64),
  imports: z.array(edge).max(64),
  scopes: z.array(z.string().min(1).max(128)).max(64),
});
export const grant = edge.extend({ targetIdentity: z.string().regex(/^[a-f0-9]{64}$/) });
const policy = z.strictObject({ declaration, grants: z.array(grant).max(64) });

export type ConsoleApp = z.infer<typeof policy> & {
  appId: string;
  name: string;
  version: string;
  source: "store" | "developer" | "trust-domain" | "sideload";
  status: "active" | "pending_authorization" | "revoked" | "suspended" | "uninstalled";
  identity: string;
  manifestHash: string;
  keyFingerprint: string;
  granted: string[];
};

export function readPolicy(value: unknown) {
  const parsed = z.tuple([policy]).safeParse(value);
  return parsed.success ? parsed.data[0] : { declaration: { exports: [], imports: [], scopes: [] }, grants: [] };
}
