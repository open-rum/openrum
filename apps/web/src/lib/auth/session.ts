import { tr } from "@/i18n";
import { devMockMode } from "@/demo/mode";
import { queryOptions } from "@tanstack/react-query";

export type SessionUser = {
  userId: string;
  email: string;
  displayName: string;
  instanceRole?: "instance_owner" | "instance_admin";
  accessStatus?: "approved" | "pending";
  hasPassword?: boolean;
  ldapReauthentication?: boolean;
  /** Organizations this account has asked to join and not yet heard back from. */
  pendingOrganizations?: string[];
  /** Profile picture reference, see lib/avatar.ts. Absent when none was chosen. */
  avatar?: string;
};

export type SetupStatus = {
  ldapLabel?: string;
  initialized: boolean;
};

type ErrorEnvelope = {
  error?: { code?: string; message?: string; requestId?: string };
};

export class HTTPError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly requestId: string,
    message: string,
    /** The parsed response body, for endpoints that explain a refusal in it. */
    readonly body?: unknown,
  ) {
    super(message);
  }
}

/**
 * fetch() rejected without a response: the request never reached OpenRUM, so there is no
 * Request ID. An ad or privacy blocker (ERR_BLOCKED_BY_CLIENT) or a network failure does this.
 */
export class RequestNotSentError extends Error {
  constructor(
    readonly method: string,
    /** The request path without its query string, which may hold search text. */
    readonly path: string,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "RequestNotSentError";
  }
}

/** Calls fetch, turning a rejection other than a cancellation into RequestNotSentError. */
export async function sendRequest(path: string, init: RequestInit): Promise<Response> {
  try {
    if (import.meta.env.VITE_DEMO_MODE === "true" || (import.meta.env.DEV && devMockMode)) {
      const { respond } = await import("@/demo/api");
      init.signal?.throwIfAborted();
      return respond(path, init);
    }
    return await fetch(path, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new RequestNotSentError(init.method ?? "GET", path.split("?")[0] ?? path, error);
  }
}

type APIOptions = {
  redirectOnUnauthorized?: boolean;
};

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  options: APIOptions = {},
): Promise<T> {
  const response = await sendRequest(path, {
    ...init,
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...init.headers,
    },
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as ErrorEnvelope | null;
    const error = new HTTPError(
      response.status,
      payload?.error?.code ?? "REQUEST_FAILED",
      payload?.error?.requestId ?? response.headers.get("X-Request-ID") ?? "",
      payload?.error?.message ?? tr("请求失败，请稍后重试。"),
    );
    if (options.redirectOnUnauthorized && isSessionExpired(response.status, payload?.error?.code))
      redirectToLogin(true);
    throw error;
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function sessionQueryOptions() {
  return queryOptions({
    queryKey: ["auth", "session"] as const,
    queryFn: ({ signal }) =>
      apiFetch<SessionUser>("/api/v1/auth/me", { signal }, { redirectOnUnauthorized: false }),
    retry: false,
    staleTime: 60_000,
  });
}

export function getSetupStatus(signal?: AbortSignal) {
  return apiFetch<SetupStatus>(
    "/api/v1/setup/status",
    { signal },
    { redirectOnUnauthorized: false },
  );
}

export function setupStatusQueryOptions() {
  return queryOptions({
    queryKey: ["auth", "setup-status"] as const,
    queryFn: ({ signal }) => getSetupStatus(signal),
    retry: false,
    staleTime: 10_000,
  });
}

export function login(input: { email: string; password: string }) {
  return apiFetch<SessionUser>(
    "/api/v1/auth/login",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    { redirectOnUnauthorized: false },
  );
}

export function bootstrap(
  input:
    | { email: string; displayName: string; password: string }
    | { ldap: { username: string; password: string } },
) {
  return apiFetch<{ userId: string; organizationId: string }>(
    "/api/v1/setup/bootstrap",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    },
    { redirectOnUnauthorized: false },
  );
}

export function logout() {
  return apiFetch<void>(
    "/api/v1/auth/logout",
    { method: "POST", headers: csrfHeaders() },
    { redirectOnUnauthorized: false },
  );
}

export function changePassword(input: { currentPassword: string; newPassword: string }) {
  return apiFetch<void>(
    "/api/v1/auth/password",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...csrfHeaders() },
      body: JSON.stringify(input),
    },
    { redirectOnUnauthorized: true },
  );
}

export function csrfHeaders(): HeadersInit {
  return { "X-CSRF-Token": readCookie("openrum_csrf") };
}

export function safeReturnTo(value: string | null | undefined, fallback = "/") {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return fallback;
  try {
    const target = new URL(value, window.location.origin);
    if (target.origin !== window.location.origin) return fallback;
    if (
      target.pathname === "/login" ||
      target.pathname === "/setup" ||
      target.pathname.startsWith("/setup/") ||
      target.pathname === "/awaiting-access"
    )
      return fallback;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Whether a 401 means the sign-in itself has ended. The API also answers 401 to "type your
 * password again" (REAUTHENTICATION_REQUIRED, REAUTHENTICATION_FAILED), and to a bad key or
 * token; those belong to the caller to explain, and must not throw a signed-in person out as
 * if their session had expired. A 401 with no readable code, such as one from a proxy, still
 * counts as signed out.
 */
export function isSessionExpired(status: number, code?: string) {
  return status === 401 && (code === undefined || code === "UNAUTHENTICATED");
}

export function redirectToLogin(expired: boolean) {
  if (window.location.pathname === "/login") return;
  const current = safeReturnTo(
    `${window.location.pathname}${window.location.search}${window.location.hash}`,
  );
  const parameters = new URLSearchParams({ returnTo: current });
  if (expired) parameters.set("expired", "1");
  window.location.assign(`/login?${parameters.toString()}`);
}

function readCookie(name: string) {
  const prefix = `${name}=`;
  const value = document.cookie.split("; ").find((entry) => entry.startsWith(prefix));
  return value ? decodeURIComponent(value.slice(prefix.length)) : "";
}
