import { describe, expect, it } from "vitest";
import { accessTokenState, type AccessToken } from "./accessTokens";

const base: AccessToken = {
  id: "t",
  organizationId: "o",
  organizationName: "Org",
  name: "Cursor",
  tokenPrefix: "orpat_abcdefgh",
  scopes: ["read"],
  projectIds: null,
  createdAt: "2026-12-01T00:00:00Z",
};
const now = Date.parse("2026-12-08T00:00:00Z");

describe("accessTokenState", () => {
  it("treats a token without expiry as active", () => {
    expect(accessTokenState(base, now)).toBe("active");
  });
  it("expires at the expiry instant", () => {
    expect(accessTokenState({ ...base, expiresAt: "2026-12-08T00:00:00Z" }, now)).toBe("expired");
    expect(accessTokenState({ ...base, expiresAt: "2026-12-09T00:00:00Z" }, now)).toBe("active");
  });
  it("reports revocation before expiry", () => {
    expect(
      accessTokenState(
        { ...base, expiresAt: "2026-12-01T00:00:00Z", revokedAt: "2026-11-30T00:00:00Z" },
        now,
      ),
    ).toBe("revoked");
  });
});
