# 0013. MCP clients use personal access tokens

Date: 2026-12-08

Status: Accepted

## Context

Issue #25 asks for local agents (Cursor, Claude Code and other MCP clients) to read
troubleshooting and metric data from OpenRUM with a URL and a token. The Console API only
accepts a session cookie plus CSRF token, and the only machine credential, the Upload Token
(ADR 0011), is Project-scoped and limited to Source Map uploads. Copying a session out of the
browser would give an agent every right of the person in every Organization, with no way to
narrow or revoke it on its own.

Repositories already authorize by the acting user (`GetForUser`, `actorID`), and the role
matrix in `internal/auth/rbac.go` is the single place actions are allowed.

## Decision

- **Personal, not service, tokens.** A Personal Access Token belongs to one person and one
  Organization. The secret is `orpat_` plus 32 random bytes in base64url, shown once; only its
  SHA-256 and a 14-character prefix are stored. People create, list and revoke their own
  tokens under **Settings → Account → Access tokens**; tokens cannot manage tokens.
- **Rights are an intersection.** Every request uses the owner's _current_ Organization role
  and the token's scopes: `auth.AuthorizeToken` allows an action only when both do. Four
  coarse scopes exist: `read`, `issues:write`, `project:write`, `alerts:write`. Deleting
  Projects or Organizations, managing members, identity settings and test events map to no
  scope, so no token reaches them. Demoting the owner narrows the token at once; removing them
  from the Organization or disabling the account stops it.
- **Optional bounds.** A token may list up to 100 Projects (otherwise it reaches every
  Project in the Organization, including later ones) and may expire after 1–366 days.
- **Separate route family.** Tokens are accepted only by routes wrapped in
  `httpx.RequireAccessToken`, which takes `Authorization: Bearer orpat_…` and never a cookie,
  so CSRF does not apply. Each token is limited to 300 requests per minute in Redis, failing
  open when Redis is unavailable. Creation and revocation are written to the audit log.
- The first version of the Console offers read-only tokens; the write scopes exist in the
  schema and role matrix for the write tools that follow.

- **Stateless MCP endpoint.** `POST /mcp` serves the official Go SDK's Streamable HTTP
  handler in stateless, JSON-response mode inside the API process. No session is kept
  between calls, so any API replica can answer any request and nothing needs sticky routing
  or shared session storage. The SDK's DNS-rebinding guard is off because it refuses requests
  a same-host reverse proxy forwards, and the endpoint trusts only the Bearer token, not the
  network it is reached from. `OPENRUM_MCP_ENABLED=false` removes the route.
- **Tools fetch, agents conclude.** Tools call the same `internal/query` and
  `internal/metadata` repositories as the Console handlers, in process, and reuse the
  handlers' parameter parsing (`IssueFiltersFromValues` and friends) so a filter means the
  same thing in both. They return detail (Issues, events, logs, sessions, failed requests)
  or statistics computed with the Console's definitions (`query_metrics`, funnels, journeys),
  bounded to 100 items per call with trimmed stacks. No tool compares releases or explains a
  cause; that is the calling agent's job, which keeps every claim traceable to returned data.
- **Read first.** The first release offers only read tools. Write tools (Issue status,
  Project settings, alerts) will need the write scopes and an audit record per call.

## Consequences

- An agent's access can be narrowed, expired and revoked without touching the person's
  sessions, and leaking a read token exposes reading one Organization, not changing it.
- Tokens follow membership changes without extra bookkeeping, at the cost of one membership
  join on every authenticated request.
- The API now has three authentication paths (session, Upload Token, Personal Access Token);
  each route family must keep its own middleware and tests so none widens silently.
- Organization Owners cannot yet see or revoke members' tokens; removing a member is the
  current way to stop them.
- MCP clients that only support OAuth cannot connect yet; they need a client that can send
  a static `Authorization` header.
- Tool schemas become a public contract for agents: renaming a tool or argument breaks
  saved prompts and should be treated like an API change.
