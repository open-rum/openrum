import { tr } from "@/i18n";
import { z } from "zod";
import { csrfHeaders } from "@/lib/auth/session";
import { requestJSON, requestNoContent } from "./client";

const isoTime = z.iso.datetime({ offset: true });

export const accessTokenScopes = ["read", "issues:write", "project:write", "alerts:write"] as const;
export type AccessTokenScope = (typeof accessTokenScopes)[number];

export const accessTokenSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  organizationName: z.string(),
  name: z.string(),
  tokenPrefix: z.string(),
  scopes: z.array(z.enum(accessTokenScopes)),
  /** Null means every project in the organization. */
  projectIds: z.array(z.string()).nullable(),
  expiresAt: isoTime.nullable().optional(),
  createdAt: isoTime,
  lastUsedAt: isoTime.nullable().optional(),
  revokedAt: isoTime.nullable().optional(),
});
const accessTokenListSchema = z.object({ tokens: z.array(accessTokenSchema) });
const createdAccessTokenSchema = z.object({ token: accessTokenSchema, secret: z.string() });

export type AccessToken = z.infer<typeof accessTokenSchema>;

export type CreateAccessTokenInput = {
  name: string;
  organizationId: string;
  scopes: AccessTokenScope[];
  projectIds: string[] | null;
  expiresInDays: number | null;
};

const tokensPath = "/api/v1/me/access-tokens";

export function listAccessTokens(signal?: AbortSignal) {
  return requestJSON(accessTokenListSchema, tokensPath, { signal });
}

export function createAccessToken(input: CreateAccessTokenInput) {
  return requestJSON(createdAccessTokenSchema, tokensPath, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...csrfHeaders() },
    body: JSON.stringify(input),
  });
}

export function revokeAccessToken(tokenId: string) {
  return requestNoContent(
    `${tokensPath}/${encodeURIComponent(tokenId)}`,
    { method: "DELETE", headers: csrfHeaders() },
    tr("吊销访问令牌失败，请稍后重试。"),
  );
}

/** Token state at `now`: revoked wins over expired. */
export function accessTokenState(token: AccessToken, now = Date.now()) {
  if (token.revokedAt) return "revoked" as const;
  if (token.expiresAt && Date.parse(token.expiresAt) <= now) return "expired" as const;
  return "active" as const;
}
