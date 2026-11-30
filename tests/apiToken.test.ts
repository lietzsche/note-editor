import { describe, expect, it, vi } from "vitest";
import type { Context } from "hono";
import {
  API_TOKEN_MAX_COUNT,
  API_TOKEN_NAME_MAX_LENGTH,
  API_TOKEN_PREFIX,
  extractBearerToken,
  generateApiToken,
  hashApiToken,
  hasRequiredScope,
  normalizeRequestedScopes,
  parseTokenScopes,
  requireAuth,
} from "../functions/api/_lib/apiToken";
import type { Env } from "../functions/api/_lib/types";

type MockTokenRow = {
  id: string;
  user_id: string;
  username: string;
  token_hash: string;
  scopes: string;
  expires_at: string | null;
  revoked_at: string | null;
};

type MockSessionRow = {
  id: string;
  user_id: string;
  username: string;
};

async function createSignedSessionCookie(
  secret: string,
  session: { sessionId: string; userId: string; username: string }
): Promise<string> {
  const payloadJson = JSON.stringify({
    v: 2,
    activeSessionId: session.sessionId,
    sessions: [session],
  });
  const enc = new TextEncoder();
  const payloadB64 = btoa(String.fromCharCode(...enc.encode(payloadJson)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(payloadB64));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sigBuf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `session=${payloadB64}.${sigB64}`;
}

function createMockContext(options: {
  authorization?: string;
  cookie?: string;
  tokenRow?: MockTokenRow | null;
  sessionRows?: MockSessionRow[];
  throwExecutionCtx?: boolean;
}) {
  const updateCalls: Array<{ sql: string; args: unknown[] }> = [];
  const waitUntilPromises: Promise<unknown>[] = [];

  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: vi.fn((...args: unknown[]) => ({
        first: vi.fn(async () => {
          if (sql.includes("FROM api_tokens")) {
            return options.tokenRow ?? null;
          }
          return null;
        }),
        all: vi.fn(async () => {
          if (sql.includes("FROM sessions")) {
            return { results: options.sessionRows ?? [] };
          }
          return { results: [] };
        }),
        run: vi.fn(async () => {
          updateCalls.push({ sql, args });
          return { success: true };
        }),
      })),
    })),
  };

  const headers: Record<string, string | undefined> = {
    authorization: options.authorization,
    cookie: options.cookie,
  };

  const ctxObj = {
    req: {
      url: "https://notes.example.com/api/notes",
      header: (name: string) => headers[name.toLowerCase()],
    },
    env: {
      DB: db as unknown as D1Database,
      ASSETS: {} as Fetcher,
      AUTH_SESSION_SECRET: "test-secret-key",
    },
    get executionCtx() {
      if (options.throwExecutionCtx) {
        throw new Error("No execution context");
      }
      return {
        waitUntil: (promise: Promise<unknown>) => {
          waitUntilPromises.push(promise);
        },
        passThroughOnException: () => {},
      };
    },
  };

  return {
    c: ctxObj as unknown as Context<{ Bindings: Env }>,
    updateCalls,
    waitUntilPromises,
  };
}

describe("apiToken pure utilities", () => {
  it("exports expected constants", () => {
    expect(API_TOKEN_PREFIX).toBe("ne_");
    expect(API_TOKEN_MAX_COUNT).toBe(20);
    expect(API_TOKEN_NAME_MAX_LENGTH).toBe(60);
  });

  it("generates a 67-char token with ne_ prefix, 64 lowercase hex chars, and 10-char tokenPrefix", () => {
    const first = generateApiToken();
    const second = generateApiToken();

    expect(first.rawToken).toMatch(/^ne_[0-9a-f]{64}$/);
    expect(first.rawToken).toHaveLength(67);
    expect(first.tokenPrefix).toBe(first.rawToken.slice(0, 10));
    expect(first.tokenPrefix).toHaveLength(10);
    expect(first.rawToken).not.toBe(second.rawToken);
  });

  it("hashes tokens deterministically with SHA-256 hex", async () => {
    const known = await hashApiToken("abc");
    expect(known).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );

    const { rawToken } = generateApiToken();
    const h1 = await hashApiToken(rawToken);
    const h2 = await hashApiToken(rawToken);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
  });

  it("parses comma-separated token scopes in canonical order", () => {
    expect(parseTokenScopes("read,write")).toEqual(["read", "write"]);
    expect(parseTokenScopes("write,read")).toEqual(["read", "write"]);
    expect(parseTokenScopes("read")).toEqual(["read"]);
    expect(parseTokenScopes(" read , write , unknown ")).toEqual(["read", "write"]);
    expect(parseTokenScopes("")).toEqual([]);
  });

  it("normalizes requested scopes and rejects invalid inputs", () => {
    expect(normalizeRequestedScopes(undefined)).toEqual(["read", "write"]);
    expect(normalizeRequestedScopes(["read"])).toEqual(["read"]);
    expect(normalizeRequestedScopes(["write"])).toEqual(["read", "write"]);
    expect(normalizeRequestedScopes(["write", "read", "read"])).toEqual([
      "read",
      "write",
    ]);

    expect(normalizeRequestedScopes([])).toBeNull();
    expect(normalizeRequestedScopes(null)).toBeNull();
    expect(normalizeRequestedScopes("read")).toBeNull();
    expect(normalizeRequestedScopes(["admin"])).toBeNull();
    expect(normalizeRequestedScopes(["read", "delete"])).toBeNull();
    expect(normalizeRequestedScopes([123])).toBeNull();
  });

  it("checks required scope membership", () => {
    expect(hasRequiredScope(["read"], "read")).toBe(true);
    expect(hasRequiredScope(["read"], "write")).toBe(false);
    expect(hasRequiredScope(["read", "write"], "write")).toBe(true);
    expect(hasRequiredScope([], "read")).toBe(false);
  });

  it("extracts Bearer tokens and handles malformed headers", () => {
    expect(extractBearerToken(undefined)).toEqual({ present: false });
    expect(extractBearerToken("")).toEqual({ present: true, token: null });
    expect(extractBearerToken("   ")).toEqual({ present: true, token: null });
    expect(extractBearerToken("Bearer")).toEqual({ present: true, token: null });
    expect(extractBearerToken("Bearer   ")).toEqual({ present: true, token: null });
    expect(extractBearerToken("Basic dXNlcjpwYXNz")).toEqual({
      present: true,
      token: null,
    });
    expect(extractBearerToken("Bearer tok1 tok2")).toEqual({
      present: true,
      token: null,
    });

    expect(extractBearerToken("Bearer ne_abc123")).toEqual({
      present: true,
      token: "ne_abc123",
    });
    expect(extractBearerToken("  bearer   ne_abc123  ")).toEqual({
      present: true,
      token: "ne_abc123",
    });
    expect(extractBearerToken("BEARER ne_XYZ")).toEqual({
      present: true,
      token: "ne_XYZ",
    });
  });
});

describe("requireAuth", () => {
  it("authenticates a valid Bearer token and schedules last_used_at update", async () => {
    const { rawToken } = generateApiToken();
    const tokenHash = await hashApiToken(rawToken);
    const { c, updateCalls, waitUntilPromises } = createMockContext({
      authorization: `Bearer ${rawToken}`,
      tokenRow: {
        id: "tok-1",
        user_id: "user-1",
        username: "alice",
        token_hash: tokenHash,
        scopes: "read,write",
        expires_at: null,
        revoked_at: null,
      },
    });

    const result = await requireAuth(c, "write");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.auth).toEqual({
        userId: "user-1",
        username: "alice",
        authType: "api_token",
        tokenId: "tok-1",
        scopes: ["read", "write"],
      });
    }
    expect(waitUntilPromises).toHaveLength(1);
    await Promise.all(waitUntilPromises);
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].sql).toContain("UPDATE api_tokens SET last_used_at");
    expect(updateCalls[0].args[1]).toBe("tok-1");
  });

  it("does not fall back to session cookie when Authorization header is invalid", async () => {
    const cookie = await createSignedSessionCookie("test-secret-key", {
      sessionId: "sess-1",
      userId: "user-1",
      username: "alice",
    });

    const { c } = createMockContext({
      authorization: "Bearer ne_invalid_token",
      cookie,
      tokenRow: null,
      sessionRows: [{ id: "sess-1", user_id: "user-1", username: "alice" }],
    });

    const result = await requireAuth(c, "read");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
      const body = (await result.response.json()) as { error: { code: string } };
      expect(body.error.code).toBe("UNAUTHORIZED");
    }
  });

  it("rejects malformed Authorization header without falling back to session cookie", async () => {
    const cookie = await createSignedSessionCookie("test-secret-key", {
      sessionId: "sess-1",
      userId: "user-1",
      username: "alice",
    });

    const { c } = createMockContext({
      authorization: "Basic dXNlcjpwYXNz",
      cookie,
      sessionRows: [{ id: "sess-1", user_id: "user-1", username: "alice" }],
    });

    const result = await requireAuth(c, "read");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
    }
  });

  it("rejects revoked tokens with 401", async () => {
    const { rawToken } = generateApiToken();
    const tokenHash = await hashApiToken(rawToken);
    const { c } = createMockContext({
      authorization: `Bearer ${rawToken}`,
      tokenRow: {
        id: "tok-revoked",
        user_id: "user-1",
        username: "alice",
        token_hash: tokenHash,
        scopes: "read,write",
        expires_at: null,
        revoked_at: "2026-01-01T00:00:00.000Z",
      },
    });

    const result = await requireAuth(c, "read");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
    }
  });

  it("rejects expired tokens with 401", async () => {
    const { rawToken } = generateApiToken();
    const tokenHash = await hashApiToken(rawToken);
    const { c } = createMockContext({
      authorization: `Bearer ${rawToken}`,
      tokenRow: {
        id: "tok-expired",
        user_id: "user-1",
        username: "alice",
        token_hash: tokenHash,
        scopes: "read,write",
        expires_at: "2020-01-01T00:00:00.000Z",
        revoked_at: null,
      },
    });

    const result = await requireAuth(c, "read");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
    }
  });

  it("returns 403 INSUFFICIENT_SCOPE when a read-only token requests write scope", async () => {
    const { rawToken } = generateApiToken();
    const tokenHash = await hashApiToken(rawToken);
    const { c } = createMockContext({
      authorization: `Bearer ${rawToken}`,
      tokenRow: {
        id: "tok-readonly",
        user_id: "user-1",
        username: "alice",
        token_hash: tokenHash,
        scopes: "read",
        expires_at: null,
        revoked_at: null,
      },
    });

    const writeResult = await requireAuth(c, "write");
    expect(writeResult.ok).toBe(false);
    if (!writeResult.ok) {
      expect(writeResult.response.status).toBe(403);
      const body = (await writeResult.response.json()) as { error: { code: string } };
      expect(body.error.code).toBe("INSUFFICIENT_SCOPE");
    }

    const readResult = await requireAuth(c, "read");
    expect(readResult.ok).toBe(true);
  });

  it("handles missing executionCtx gracefully when updating last_used_at", async () => {
    const { rawToken } = generateApiToken();
    const tokenHash = await hashApiToken(rawToken);
    const { c } = createMockContext({
      authorization: `Bearer ${rawToken}`,
      throwExecutionCtx: true,
      tokenRow: {
        id: "tok-no-ctx",
        user_id: "user-1",
        username: "alice",
        token_hash: tokenHash,
        scopes: "read,write",
        expires_at: null,
        revoked_at: null,
      },
    });

    const result = await requireAuth(c, "read");
    expect(result.ok).toBe(true);
  });

  it("falls back to session cookie when Authorization header is absent", async () => {
    const cookie = await createSignedSessionCookie("test-secret-key", {
      sessionId: "sess-1",
      userId: "user-1",
      username: "alice",
    });

    const { c } = createMockContext({
      cookie,
      sessionRows: [{ id: "sess-1", user_id: "user-1", username: "alice" }],
    });

    const result = await requireAuth(c, "write");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.auth).toEqual({
        userId: "user-1",
        username: "alice",
        authType: "session",
        scopes: ["read", "write"],
      });
    }
  });

  it("returns 401 when both Authorization header and session are absent", async () => {
    const { c } = createMockContext({});

    const result = await requireAuth(c, "read");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
    }
  });
});
