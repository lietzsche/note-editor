import type { Context } from "hono";
import { getSession } from "./auth";
import { err, unauthorized } from "./response";
import type { ApiTokenScope, AuthenticatedUser, Env } from "./types";

export const API_TOKEN_PREFIX = "ne_";
export const API_TOKEN_MAX_COUNT = 20;
export const API_TOKEN_NAME_MAX_LENGTH = 60;

const VALID_SCOPES: readonly ApiTokenScope[] = ["read", "write"];
const TOKEN_RANDOM_BYTES = 32;
const TOKEN_PREFIX_LENGTH = 10;

type ApiTokenAuthRow = {
  id: string;
  user_id: string;
  username: string;
  token_hash: string;
  scopes: string;
  expires_at: string | null;
  revoked_at: string | null;
};

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type SubtleCryptoWithTimingSafeEqual = SubtleCrypto & {
  timingSafeEqual?: (
    a: ArrayBufferView | ArrayBuffer,
    b: ArrayBufferView | ArrayBuffer
  ) => boolean;
};

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;

  const subtle = crypto.subtle as SubtleCryptoWithTimingSafeEqual;
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(a, b);
  }

  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function generateApiToken(): { rawToken: string; tokenPrefix: string } {
  const bytes = new Uint8Array(TOKEN_RANDOM_BYTES);
  crypto.getRandomValues(bytes);
  const rawToken = `${API_TOKEN_PREFIX}${bytesToHex(bytes)}`;
  const tokenPrefix = rawToken.slice(0, TOKEN_PREFIX_LENGTH);
  return { rawToken, tokenPrefix };
}

export async function hashApiToken(rawToken: string): Promise<string> {
  const encoded = new TextEncoder().encode(rawToken);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return bytesToHex(new Uint8Array(digest));
}

export function parseTokenScopes(raw: string): ApiTokenScope[] {
  const seen = new Set<string>(
    raw
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
  );
  return VALID_SCOPES.filter((scope) => seen.has(scope));
}

export function normalizeRequestedScopes(input: unknown): ApiTokenScope[] | null {
  if (input === undefined) {
    return ["read", "write"];
  }

  if (!Array.isArray(input) || input.length === 0) {
    return null;
  }

  const seen = new Set<ApiTokenScope>();
  for (const item of input) {
    if (item !== "read" && item !== "write") {
      return null;
    }
    seen.add(item);
  }

  // 쓰기 권한 토큰은 작성/수정 대상 리소스를 조회할 수 있도록 읽기 권한을 항상 포함한다.
  if (seen.has("write")) {
    seen.add("read");
  }

  return VALID_SCOPES.filter((scope) => seen.has(scope));
}

export function hasRequiredScope(
  scopes: readonly ApiTokenScope[],
  required: ApiTokenScope
): boolean {
  return scopes.includes(required);
}

export function extractBearerToken(
  authHeader: string | undefined
): { present: false } | { present: true; token: string | null } {
  if (authHeader === undefined) {
    return { present: false };
  }

  const trimmed = authHeader.trim();
  const match = /^bearer\s+(\S+)$/i.exec(trimmed);
  if (!match) {
    return { present: true, token: null };
  }

  return { present: true, token: match[1] };
}

export async function requireAuth(
  c: Context<{ Bindings: Env }>,
  requiredScope?: ApiTokenScope
): Promise<{ ok: true; auth: AuthenticatedUser } | { ok: false; response: Response }> {
  const extracted = extractBearerToken(c.req.header("authorization"));

  if (extracted.present) {
    if (!extracted.token || !extracted.token.startsWith(API_TOKEN_PREFIX)) {
      return { ok: false, response: unauthorized() };
    }

    const tokenHash = await hashApiToken(extracted.token);
    const row = await c.env.DB.prepare(
      `SELECT t.id, t.user_id, u.username, t.token_hash, t.scopes, t.expires_at, t.revoked_at
       FROM api_tokens t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
      .bind(tokenHash)
      .first<ApiTokenAuthRow>();

    if (!row) {
      return { ok: false, response: unauthorized() };
    }

    const enc = new TextEncoder();
    if (!timingSafeEqualBytes(enc.encode(tokenHash), enc.encode(row.token_hash))) {
      return { ok: false, response: unauthorized() };
    }

    const nowIso = new Date().toISOString();
    if (row.revoked_at !== null) {
      return { ok: false, response: unauthorized() };
    }
    if (row.expires_at !== null && row.expires_at <= nowIso) {
      return { ok: false, response: unauthorized() };
    }

    const scopes = parseTokenScopes(row.scopes);
    if (requiredScope && !hasRequiredScope(scopes, requiredScope)) {
      return {
        ok: false,
        response: err("INSUFFICIENT_SCOPE", "이 작업을 수행할 토큰 권한이 없습니다.", 403),
      };
    }

    const updatePromise = c.env.DB.prepare(
      "UPDATE api_tokens SET last_used_at = ? WHERE id = ?"
    )
      .bind(nowIso, row.id)
      .run()
      .catch(() => {
        // last_used_at 갱신 실패가 인증 자체를 실패시키지 않도록 무시한다.
      });

    try {
      c.executionCtx.waitUntil(updatePromise);
    } catch {
      // executionCtx가 없는 테스트 환경 등에서는 비동기 갱신만 시도한다.
    }

    return {
      ok: true,
      auth: {
        userId: row.user_id,
        username: row.username,
        authType: "api_token",
        tokenId: row.id,
        scopes,
      },
    };
  }

  const session = await getSession(c);
  if (!session) {
    return { ok: false, response: unauthorized() };
  }

  return {
    ok: true,
    auth: {
      userId: session.userId,
      username: session.username,
      authType: "session",
      scopes: ["read", "write"],
    },
  };
}
