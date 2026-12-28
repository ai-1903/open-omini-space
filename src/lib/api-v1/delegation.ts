import "server-only";

import { createPublicKey } from "node:crypto";
import { SignJWT, errors, jwtVerify } from "jose";
import { z } from "zod";

import { ApiV1Error } from "./protocol";
import { coreSigningKey } from "./security";

const ISSUER = "omini-space/api-v1";
const TOKEN_TYPE = "omini-app-user+jwt";
const PROFILE_SCOPE = "user:profile:read";

export async function createUserDelegation(userId: string, appId: string) {
  const token = await new SignJWT({ scope: PROFILE_SCOPE })
    .setProtectedHeader({ alg: "EdDSA", typ: TOKEN_TYPE })
    .setIssuer(ISSUER)
    .setSubject(userId)
    .setAudience(appId)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(coreSigningKey());
  return { token, expiresIn: 300 };
}

export async function delegatedUserId(request: Request, appId: string): Promise<string> {
  const value = request.headers.get("Authorization");
  if (!value) throw new ApiV1Error("AUTH_MISSING");
  const token = /^Bearer ([A-Za-z0-9_.-]{1,4096})$/i.exec(value)?.[1];
  if (!token) throw new ApiV1Error("AUTH_INVALID_SIGNATURE");

  const key = createPublicKey(coreSigningKey());
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ["EdDSA"],
      issuer: ISSUER,
      audience: appId,
      typ: TOKEN_TYPE,
      maxTokenAge: 300,
      requiredClaims: ["exp", "iat", "sub"],
    });
    const subject = z.uuid().safeParse(payload.sub);
    if (!subject.success || payload.scope !== PROFILE_SCOPE) throw new ApiV1Error("SCOPE_DENIED");
    return subject.data;
  } catch (error) {
    if (error instanceof ApiV1Error) throw error;
    if (error instanceof errors.JWTExpired) throw new ApiV1Error("AUTH_TOKEN_EXPIRED");
    throw new ApiV1Error("AUTH_INVALID_SIGNATURE");
  }
}
