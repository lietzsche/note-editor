import { Context, Hono } from "hono";
import type { AccountSummary, Env } from "./_lib/types";
import {
  createSession,
  getSession,
  getSessionContext,
  switchSession,
  clearSession,
  hashPassword,
  verifyPassword,
  shouldRehashPassword,
  MAX_MULTI_SESSIONS,
} from "./_lib/auth";
import {
  ok,
  created,
  noContent,
  err,
  unauthorized,
  notFound,
  forbidden,
} from "./_lib/response";
import {
  validateShareToken,
  incrementAccessCount,
  getShareTokenForNote,
  upsertShareToken,
  deactivateShareToken,
} from "./_lib/share";
import {
  API_TOKEN_MAX_COUNT,
  API_TOKEN_NAME_MAX_LENGTH,
  extractBearerToken,
  generateApiToken,
  hashApiToken,
  normalizeRequestedScopes,
  parseTokenScopes,
  requireAuth,
} from "./_lib/apiToken";
import {
  buildLlmsTxt,
  buildMarkdownApiDocs,
  buildOpenApiSpec,
} from "./_lib/apiSpec";

const app = new Hono<{ Bindings: Env }>();

const DEFAULT_GROUP_NAME = "미분류";
const GROUP_NAME_MAX_LENGTH = 40;
const GROUP_MAX_COUNT = 30;
const NOTE_TITLE_MAX_LENGTH = 120;
const NOTE_CONTENT_MAX_LENGTH = 20_000;
const ADMIN_USER_LIST_LIMIT = 20;
const PASSWORD_RESET_AUDIT_LIMIT = 50;
const TEMP_PASSWORD_LENGTH = 16;
const TEMP_PASSWORD_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

app.onError((error) => {
  if (error instanceof SyntaxError) {
    return err("BAD_JSON", "요청 JSON 형식이 올바르지 않습니다.", 400);
  }

  console.error(error);
  return err("INTERNAL", "서버 오류가 발생했습니다.", 500);
});

const EXTERNAL_API_CORS_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const EXTERNAL_API_CORS_HEADERS = "Authorization, Content-Type";

function isExternalApiCorsPath(pathname: string): boolean {
  return (
    pathname === "/api/notes" ||
    pathname.startsWith("/api/notes/") ||
    pathname === "/api/groups" ||
    pathname.startsWith("/api/groups/") ||
    pathname === "/api/auth/me" ||
    pathname.startsWith("/api/shared/")
  );
}

app.use("/api/*", async (c, next) => {
  const pathname = new URL(c.req.url).pathname;
  if (!isExternalApiCorsPath(pathname)) {
    await next();
    return;
  }

  if (c.req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": EXTERNAL_API_CORS_METHODS,
        "Access-Control-Allow-Headers": EXTERNAL_API_CORS_HEADERS,
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  await next();

  const headers = new Headers(c.res.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", EXTERNAL_API_CORS_METHODS);
  headers.set("Access-Control-Allow-Headers", EXTERNAL_API_CORS_HEADERS);
  c.res = new Response(c.res.body, {
    status: c.res.status,
    statusText: c.res.statusText,
    headers,
  });
});

function validateGroupName(name: string) {
  const normalizedName = name.trim();

  if (normalizedName.length < 1 || normalizedName.length > GROUP_NAME_MAX_LENGTH) {
    return err("VALIDATION", `그룹명은 1~${GROUP_NAME_MAX_LENGTH}자여야 합니다.`);
  }

  return normalizedName;
}

async function findOwnedGroup(
  db: D1Database,
  userId: string,
  groupId: string
) {
  return db.prepare(
    "SELECT id, name, position FROM groups WHERE id = ? AND user_id = ?"
  )
    .bind(groupId, userId)
    .first<{ id: string; name: string; position: number }>();
}

async function getDefaultGroupId(db: D1Database, userId: string) {
  const defaultGroup = await db.prepare(
    "SELECT id FROM groups WHERE user_id = ? AND name = ?"
  )
    .bind(userId, DEFAULT_GROUP_NAME)
    .first<{ id: string }>();

  return defaultGroup?.id ?? null;
}

type OwnedNote = {
  id: string;
  title: string;
  content: string;
  group_id: string | null;
  sort_order: number;
  updated_at: string;
  deleted_at: string | null;
};

async function findOwnedNote(
  db: D1Database,
  userId: string,
  noteId: string
) {
  return db.prepare(
    "SELECT id, title, content, group_id, sort_order, updated_at, deleted_at FROM pages WHERE id = ? AND user_id = ?"
  )
    .bind(noteId, userId)
    .first<OwnedNote>();
}

async function hasDuplicateGroupName(
  db: D1Database,
  userId: string,
  groupName: string,
  excludeGroupId?: string
) {
  const query = excludeGroupId
    ? db.prepare(
      "SELECT id FROM groups WHERE user_id = ? AND name = ? AND id != ?"
    ).bind(userId, groupName, excludeGroupId)
    : db.prepare(
      "SELECT id FROM groups WHERE user_id = ? AND name = ?"
    ).bind(userId, groupName);

  const existingGroup = await query.first<{ id: string }>();
  return Boolean(existingGroup);
}

function isAdminUsername(env: Env, username: string) {
  const adminUsernames = (env.ADMIN_USERNAMES ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return adminUsernames.includes(username);
}

function escapeLikeQuery(value: string) {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function parseQueryLimit(value: string | undefined, fallback: number, max: number) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function generateTemporaryPassword(length = TEMP_PASSWORD_LENGTH) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  return Array.from(
    bytes,
    (byte) => TEMP_PASSWORD_CHARS[byte % TEMP_PASSWORD_CHARS.length]
  ).join("");
}

async function resolveValidStartupNoteId(
  db: D1Database,
  userId: string,
  startupNoteId: string | null | undefined
): Promise<string | null> {
  if (!startupNoteId) return null;

  const note = await db.prepare(
    "SELECT id FROM pages WHERE id = ? AND user_id = ? AND deleted_at IS NULL"
  )
    .bind(startupNoteId, userId)
    .first<{ id: string }>();

  return note?.id ?? null;
}

async function resolveValidStartupGroupId(
  db: D1Database,
  userId: string,
  startupGroupId: string | null | undefined
): Promise<string | null> {
  if (!startupGroupId) return null;

  const group = await findOwnedGroup(db, userId, startupGroupId);
  return group?.id ?? null;
}

function buildAuthResponse(params: {
  userId: string;
  username: string;
  passwordResetRequired: number | boolean;
  startupNoteId: string | null;
  startupGroupId?: string | null;
  accounts: AccountSummary[];
}) {
  return {
    userId: params.userId,
    username: params.username,
    passwordChangeRequired: Boolean(params.passwordResetRequired),
    startupNoteId: params.startupNoteId,
    startupGroupId: params.startupGroupId ?? null,
    accounts: params.accounts,
  };
}

async function loadAuthSessionResponse(
  db: D1Database,
  userId: string,
  accounts: AccountSummary[]
) {
  const user = await db.prepare(
    "SELECT id, username, password_reset_required, startup_note_id, startup_group_id FROM users WHERE id = ?"
  )
    .bind(userId)
    .first<{
      id: string;
      username: string;
      password_reset_required: number;
      startup_note_id: string | null;
      startup_group_id: string | null;
    }>();

  if (!user) return null;

  const startupNoteId = await resolveValidStartupNoteId(
    db,
    user.id,
    user.startup_note_id
  );
  const startupGroupId = await resolveValidStartupGroupId(
    db,
    user.id,
    user.startup_group_id
  );

  return buildAuthResponse({
    userId: user.id,
    username: user.username,
    passwordResetRequired: user.password_reset_required,
    startupNoteId,
    startupGroupId,
    accounts,
  });
}

// ── Auth routes ────────────────────────────────────────────────────────────

app.post("/api/auth/signup", async (c) => {
  const { username, password } = await c.req.json<{
    username: string;
    password: string;
  }>();

  if (!username || username.length < 2 || username.length > 40)
    return err("VALIDATION", "username은 2~40자여야 합니다.");
  if (!password || password.length < 6)
    return err("VALIDATION", "password는 6자 이상이어야 합니다.");

  const existing = await c.env.DB.prepare(
    "SELECT id FROM users WHERE username = ?"
  )
    .bind(username)
    .first();
  if (existing) return err("CONFLICT", "이미 사용 중인 username입니다.", 409);

  const id = crypto.randomUUID();
  const password_hash = await hashPassword(password);
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    "INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)"
  )
    .bind(id, username, password_hash, now)
    .run();

  // 기본 그룹(미분류) 자동 생성
  const groupId = crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO groups (id, user_id, name, position, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)"
  )
    .bind(groupId, id, DEFAULT_GROUP_NAME, now, now)
    .run();

  const createdSession = await createSession(c, { userId: id, username });
  if (!createdSession.ok) {
    return err(
      "MAX_SESSIONS_REACHED",
      `최대 ${MAX_MULTI_SESSIONS}개 계정까지 동시에 로그인할 수 있습니다. 다른 계정을 로그아웃한 뒤 다시 시도하세요.`,
      409
    );
  }

  return c.json({
    data: buildAuthResponse({
      userId: id,
      username,
      passwordResetRequired: false,
      startupNoteId: null,
      startupGroupId: null,
      accounts: createdSession.accounts,
    }),
  }, 201);
});

// 5분 윈도우, 최대 5회 실패 시 차단
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX = 5;

app.post("/api/auth/login", async (c) => {
  const { username, password } = await c.req.json<{
    username: string;
    password: string;
  }>();

  if (!username || !password)
    return err("VALIDATION", "username과 password를 입력하세요.");

  // Rate limit 확인
  const windowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MS).toISOString();
  const attempts = await c.env.DB.prepare(
    "SELECT COUNT(*) as cnt FROM login_attempts WHERE username = ? AND attempted_at > ?"
  )
    .bind(username, windowStart)
    .first<{ cnt: number }>();

  if ((attempts?.cnt ?? 0) >= RATE_LIMIT_MAX)
    return err("RATE_LIMITED", "로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.", 429);

  const user = await c.env.DB.prepare(
    "SELECT id, username, password_hash, password_reset_required, startup_note_id, startup_group_id FROM users WHERE username = ?"
  )
    .bind(username)
    .first<{
      id: string;
      username: string;
      password_hash: string;
      password_reset_required: number;
      startup_note_id: string | null;
      startup_group_id: string | null;
    }>();

  if (!user) {
    await recordLoginAttempt(c.env.DB, username);
    await recordAuditLog(c.env.DB, "login_failure", username);
    return err("AUTH_FAILED", "자격증명이 잘못되었습니다.", 401);
  }

  const passwordVerified = await verifyPassword(password, user.password_hash);
  if (!passwordVerified) {
    await recordLoginAttempt(c.env.DB, username);
    await recordAuditLog(c.env.DB, "login_failure", username);
    return err("AUTH_FAILED", "자격증명이 잘못되었습니다.", 401);
  }

  if (shouldRehashPassword(user.password_hash)) {
    const upgradedHash = await hashPassword(password);
    await c.env.DB.prepare(
      "UPDATE users SET password_hash = ? WHERE id = ?"
    )
      .bind(upgradedHash, user.id)
      .run();
  }

  const createdSession = await createSession(c, { userId: user.id, username: user.username });
  if (!createdSession.ok) {
    return err(
      "MAX_SESSIONS_REACHED",
      `최대 ${MAX_MULTI_SESSIONS}개 계정까지 동시에 로그인할 수 있습니다. 다른 계정을 로그아웃한 뒤 다시 시도하세요.`,
      409
    );
  }

  await recordAuditLog(c.env.DB, "login_success", username);
  const startupNoteId = await resolveValidStartupNoteId(
    c.env.DB,
    user.id,
    user.startup_note_id
  );
  const startupGroupId = await resolveValidStartupGroupId(
    c.env.DB,
    user.id,
    user.startup_group_id
  );
  return c.json({
    data: buildAuthResponse({
      userId: user.id,
      username: user.username,
      passwordResetRequired: user.password_reset_required,
      startupNoteId,
      startupGroupId,
      accounts: createdSession.accounts,
    }),
  }, 200);
});

async function recordLoginAttempt(db: D1Database, username: string) {
  await db
    .prepare(
      "INSERT INTO login_attempts (id, username, attempted_at) VALUES (?, ?, ?)"
    )
    .bind(crypto.randomUUID(), username, new Date().toISOString())
    .run();
}

async function recordAuditLog(db: D1Database, eventType: string, username: string) {
  await db
    .prepare(
      "INSERT INTO audit_logs (id, event_type, username, created_at) VALUES (?, ?, ?, ?)"
    )
    .bind(crypto.randomUUID(), eventType, username, new Date().toISOString())
    .run();
}

function rejectBearerOnSessionOnlyRoute(c: Context<{ Bindings: Env }>) {
  if (extractBearerToken(c.req.header("authorization")).present) {
    return err("FORBIDDEN", "이 작업은 브라우저 세션에서만 가능합니다.", 403);
  }
  return null;
}

app.post("/api/auth/logout", async (c) => {
  const bearerBlocked = rejectBearerOnSessionOnlyRoute(c);
  if (bearerBlocked) return bearerBlocked;

  let scope: "current" | "all" = "current";
  const rawBody = await c.req.text();
  if (rawBody.trim()) {
    const parsed = JSON.parse(rawBody) as { scope?: string };
    if (parsed.scope === "all") {
      scope = "all";
    }
  }

  const result = await clearSession(c, { scope });
  for (const loggedOut of result.loggedOutSessions) {
    await recordAuditLog(c.env.DB, "logout", loggedOut.username);
  }

  if (result.nextContext) {
    const nextAuth = await loadAuthSessionResponse(
      c.env.DB,
      result.nextContext.activeSession.userId,
      result.nextContext.accounts
    );
    if (nextAuth) {
      return c.json({ data: nextAuth }, 200);
    }
  }

  return c.newResponse(null, 204);
});

app.post("/api/auth/switch", async (c) => {
  const bearerBlocked = rejectBearerOnSessionOnlyRoute(c);
  if (bearerBlocked) return bearerBlocked;

  const { userId } = await c.req.json<{ userId?: string }>();
  if (!userId || typeof userId !== "string") {
    return err("VALIDATION", "전환할 계정 ID가 필요합니다.");
  }

  const switched = await switchSession(c, userId);
  if (!switched) {
    return err("NOT_FOUND", "로그인된 계정을 찾을 수 없습니다.", 404);
  }

  const nextAuth = await loadAuthSessionResponse(
    c.env.DB,
    switched.activeSession.userId,
    switched.accounts
  );
  if (!nextAuth) return unauthorized();
  return c.json({ data: nextAuth }, 200);
});

app.put("/api/auth/startup-note", async (c) => {
  const bearerBlocked = rejectBearerOnSessionOnlyRoute(c);
  if (bearerBlocked) return bearerBlocked;

  const session = await getSession(c);
  if (!session) return unauthorized();

  const body = await c.req.json<{ noteId?: string | null }>();
  if (body.noteId === undefined || (body.noteId !== null && typeof body.noteId !== "string")) {
    return err("VALIDATION", "noteId는 문자열 또는 null이어야 합니다.");
  }

  if (body.noteId !== null) {
    const note = await findOwnedNote(c.env.DB, session.userId, body.noteId);
    if (!note) return notFound();
    if (note.deleted_at !== null) {
      return err("CONFLICT", "휴지통 노트는 시작 노트로 설정할 수 없습니다.", 409);
    }
  }

  await c.env.DB.prepare(
    "UPDATE users SET startup_note_id = ? WHERE id = ?"
  )
    .bind(body.noteId, session.userId)
    .run();

  return ok({ startupNoteId: body.noteId });
});

app.put("/api/auth/startup-group", async (c) => {
  const bearerBlocked = rejectBearerOnSessionOnlyRoute(c);
  if (bearerBlocked) return bearerBlocked;

  const session = await getSession(c);
  if (!session) return unauthorized();

  const body = await c.req.json<{ groupId?: string | null }>();
  if (body.groupId === undefined || (body.groupId !== null && typeof body.groupId !== "string")) {
    return err("VALIDATION", "groupId는 문자열 또는 null이어야 합니다.");
  }

  if (body.groupId !== null) {
    const group = await findOwnedGroup(c.env.DB, session.userId, body.groupId);
    if (!group) return notFound();
  }

  await c.env.DB.prepare(
    "UPDATE users SET startup_group_id = ? WHERE id = ?"
  )
    .bind(body.groupId, session.userId)
    .run();

  return ok({ startupGroupId: body.groupId });
});

app.get("/api/auth/me", async (c) => {
  if (extractBearerToken(c.req.header("authorization")).present) {
    const authResult = await requireAuth(c, "read");
    if (!authResult.ok) return authResult.response;
    return ok({
      userId: authResult.auth.userId,
      username: authResult.auth.username,
      authType: "api_token",
      scopes: authResult.auth.scopes,
    });
  }

  const ctx = await getSessionContext(c);
  if (!ctx) return unauthorized();

  const auth = await loadAuthSessionResponse(
    c.env.DB,
    ctx.activeSession.userId,
    ctx.accounts
  );
  if (!auth) return unauthorized();
  return ok(auth);
});

app.post("/api/auth/change-password", async (c) => {
  const bearerBlocked = rejectBearerOnSessionOnlyRoute(c);
  if (bearerBlocked) return bearerBlocked;

  const ctx = await getSessionContext(c);
  if (!ctx) return unauthorized();
  const session = ctx.activeSession;

  const { currentPassword, newPassword } = await c.req.json<{
    currentPassword: string;
    newPassword: string;
  }>();

  if (!currentPassword || !newPassword) {
    return err("VALIDATION", "currentPassword와 newPassword를 입력해주세요.");
  }
  if (newPassword.length < 6) {
    return err("VALIDATION", "새 비밀번호는 6자 이상이어야 합니다.");
  }
  if (currentPassword === newPassword) {
    return err("VALIDATION", "새 비밀번호는 현재 비밀번호와 달라야 합니다.");
  }

  const user = await c.env.DB.prepare(
    "SELECT id, username, password_hash, startup_note_id, startup_group_id FROM users WHERE id = ?"
  )
    .bind(session.userId)
    .first<{
      id: string;
      username: string;
      password_hash: string;
      startup_note_id: string | null;
      startup_group_id: string | null;
    }>();

  if (!user) return unauthorized();

  const passwordVerified = await verifyPassword(currentPassword, user.password_hash);
  if (!passwordVerified) {
    return err("AUTH_FAILED", "현재 비밀번호가 올바르지 않습니다.", 401);
  }

  const nextPasswordHash = await hashPassword(newPassword);
  const now = new Date().toISOString();

  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE users SET password_hash = ?, password_reset_required = 0 WHERE id = ?"
    ).bind(nextPasswordHash, user.id),
    c.env.DB.prepare(
      "DELETE FROM sessions WHERE user_id = ? AND id != ?"
    ).bind(user.id, session.sessionId),
    c.env.DB.prepare(
      "DELETE FROM login_attempts WHERE username = ?"
    ).bind(user.username),
    c.env.DB.prepare(
      "INSERT INTO audit_logs (id, event_type, username, created_at) VALUES (?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), "password_change", user.username, now),
  ]);

  const startupNoteId = await resolveValidStartupNoteId(
    c.env.DB,
    user.id,
    user.startup_note_id
  );
  const startupGroupId = await resolveValidStartupGroupId(
    c.env.DB,
    user.id,
    user.startup_group_id
  );
  return ok(buildAuthResponse({
    userId: user.id,
    username: user.username,
    passwordResetRequired: false,
    startupNoteId,
    startupGroupId,
    accounts: ctx.accounts,
  }));
});

app.get("/api/admin/users", async (c) => {
  const bearerBlocked = rejectBearerOnSessionOnlyRoute(c);
  if (bearerBlocked) return bearerBlocked;

  const session = await getSession(c);
  if (!session) return unauthorized();
  if (!isAdminUsername(c.env, session.username)) return forbidden();

  const search = c.req.query("search")?.trim() ?? "";
  const limit = parseQueryLimit(c.req.query("limit"), ADMIN_USER_LIST_LIMIT, 100);
  const statement = search
    ? c.env.DB.prepare(
      "SELECT id, username, created_at FROM users WHERE username LIKE ? ESCAPE '\\' ORDER BY username ASC LIMIT ?"
    ).bind(`%${escapeLikeQuery(search)}%`, limit)
    : c.env.DB.prepare(
      "SELECT id, username, created_at FROM users ORDER BY username ASC LIMIT ?"
    ).bind(limit);

  const { results } = await statement.all<{
    id: string;
    username: string;
    created_at: string;
  }>();

  return ok(results);
});

app.post("/api/admin/users/:userId/password-reset", async (c) => {
  const bearerBlocked = rejectBearerOnSessionOnlyRoute(c);
  if (bearerBlocked) return bearerBlocked;

  const session = await getSession(c);
  if (!session) return unauthorized();
  if (!isAdminUsername(c.env, session.username)) return forbidden();

  const userId = c.req.param("userId");
  const user = await c.env.DB.prepare(
    "SELECT id, username FROM users WHERE id = ?"
  )
    .bind(userId)
    .first<{ id: string; username: string }>();

  if (!user) return notFound();
  if (user.id === session.userId) {
    return err("SELF_RESET_FORBIDDEN", "현재 로그인한 관리자 계정은 여기서 초기화할 수 없습니다.", 422);
  }

  const tempPassword = generateTemporaryPassword();
  const nextPasswordHash = await hashPassword(tempPassword);
  const now = new Date().toISOString();

  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE users SET password_hash = ?, password_reset_required = 1 WHERE id = ?"
    ).bind(nextPasswordHash, user.id),
    c.env.DB.prepare(
      "DELETE FROM sessions WHERE user_id = ?"
    ).bind(user.id),
    c.env.DB.prepare(
      "DELETE FROM login_attempts WHERE username = ?"
    ).bind(user.username),
    c.env.DB.prepare(
      "INSERT INTO admin_password_resets (id, admin_user_id, admin_username, target_user_id, target_username, reset_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(
      crypto.randomUUID(),
      session.userId,
      session.username,
      user.id,
      user.username,
      "generated",
      now
    ),
  ]);

  return ok({
    userId: user.id,
    username: user.username,
    tempPassword,
    resetAt: now,
    resetBy: session.username,
  });
});

app.get("/api/admin/audit/password-resets", async (c) => {
  const bearerBlocked = rejectBearerOnSessionOnlyRoute(c);
  if (bearerBlocked) return bearerBlocked;

  const session = await getSession(c);
  if (!session) return unauthorized();
  if (!isAdminUsername(c.env, session.username)) return forbidden();

  const limit = parseQueryLimit(c.req.query("limit"), PASSWORD_RESET_AUDIT_LIMIT, 200);
  const { results } = await c.env.DB.prepare(
    "SELECT id, admin_user_id, admin_username, target_user_id, target_username, reset_mode, created_at FROM admin_password_resets ORDER BY created_at DESC LIMIT ?"
  )
    .bind(limit)
    .all<{
      id: string;
      admin_user_id: string;
      admin_username: string;
      target_user_id: string;
      target_username: string;
      reset_mode: string;
      created_at: string;
    }>();

  return ok(results);
});

// ── API token management routes (cookie session only) ──────────────────────

async function requireCookieSessionOnly(c: Context<{ Bindings: Env }>) {
  if (extractBearerToken(c.req.header("authorization")).present) {
    return {
      ok: false as const,
      response: err("FORBIDDEN", "API 토큰 관리는 브라우저 세션에서만 가능합니다.", 403),
    };
  }

  const session = await getSession(c);
  if (!session) {
    return { ok: false as const, response: unauthorized() };
  }

  return { ok: true as const, session };
}

type ApiTokenListRow = {
  id: string;
  name: string;
  token_prefix: string;
  scopes: string;
  last_used_at: string | null;
  expires_at: string | null;
  created_at: string;
};

app.get("/api/tokens", async (c) => {
  const authResult = await requireCookieSessionOnly(c);
  if (!authResult.ok) return authResult.response;
  const { session } = authResult;

  const { results } = await c.env.DB.prepare(
    `SELECT id, name, token_prefix, scopes, last_used_at, expires_at, created_at
     FROM api_tokens
     WHERE user_id = ? AND revoked_at IS NULL
     ORDER BY created_at DESC`
  )
    .bind(session.userId)
    .all<ApiTokenListRow>();

  return ok(
    results.map((row) => ({
      id: row.id,
      name: row.name,
      token_prefix: row.token_prefix,
      scopes: parseTokenScopes(row.scopes),
      last_used_at: row.last_used_at,
      expires_at: row.expires_at,
      created_at: row.created_at,
    }))
  );
});

app.post("/api/tokens", async (c) => {
  const authResult = await requireCookieSessionOnly(c);
  if (!authResult.ok) return authResult.response;
  const { session } = authResult;

  const body = await c.req.json<{
    name?: unknown;
    scopes?: unknown;
    expires_in_days?: unknown;
  }>();

  if (typeof body.name !== "string") {
    return err("VALIDATION", "name은 문자열이어야 합니다.");
  }

  const normalizedName = body.name.trim();
  if (normalizedName.length < 1 || normalizedName.length > API_TOKEN_NAME_MAX_LENGTH) {
    return err(
      "VALIDATION",
      `토큰 이름은 1~${API_TOKEN_NAME_MAX_LENGTH}자여야 합니다.`
    );
  }

  const scopes = normalizeRequestedScopes(body.scopes);
  if (!scopes) {
    return err("VALIDATION", "scopes는 read, write 중 하나 이상의 배열이어야 합니다.");
  }

  const now = new Date();
  const nowIso = now.toISOString();
  let expiresAt: string | null = null;

  if (body.expires_in_days !== undefined && body.expires_in_days !== null) {
    if (
      typeof body.expires_in_days !== "number" ||
      !Number.isInteger(body.expires_in_days) ||
      body.expires_in_days < 1 ||
      body.expires_in_days > 365
    ) {
      return err("VALIDATION", "expires_in_days는 1~365 사이의 정수여야 합니다.");
    }
    expiresAt = new Date(now.getTime() + body.expires_in_days * 86_400_000).toISOString();
  }

  const count = await c.env.DB.prepare(
    "SELECT COUNT(*) as cnt FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL"
  )
    .bind(session.userId)
    .first<{ cnt: number }>();

  if ((count?.cnt ?? 0) >= API_TOKEN_MAX_COUNT) {
    return err(
      "LIMIT",
      `API 토큰은 최대 ${API_TOKEN_MAX_COUNT}개까지 발급할 수 있습니다.`,
      422
    );
  }

  const id = crypto.randomUUID();
  const { rawToken, tokenPrefix } = generateApiToken();
  const tokenHash = await hashApiToken(rawToken);
  const scopesValue = scopes.join(",");

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO api_tokens (id, user_id, name, token_prefix, token_hash, scopes, last_used_at, expires_at, revoked_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?)`
    ).bind(
      id,
      session.userId,
      normalizedName,
      tokenPrefix,
      tokenHash,
      scopesValue,
      expiresAt,
      nowIso
    ),
    c.env.DB.prepare(
      "INSERT INTO audit_logs (id, event_type, username, created_at) VALUES (?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), "api_token_created", session.username, nowIso),
  ]);

  return created({
    id,
    name: normalizedName,
    token: rawToken,
    token_prefix: tokenPrefix,
    scopes,
    last_used_at: null,
    expires_at: expiresAt,
    created_at: nowIso,
  });
});

app.delete("/api/tokens/:id", async (c) => {
  const authResult = await requireCookieSessionOnly(c);
  if (!authResult.ok) return authResult.response;
  const { session } = authResult;

  const tokenId = c.req.param("id");
  if (!tokenId) return notFound();

  const existing = await c.env.DB.prepare(
    "SELECT id FROM api_tokens WHERE id = ? AND user_id = ? AND revoked_at IS NULL"
  )
    .bind(tokenId, session.userId)
    .first<{ id: string }>();

  if (!existing) return notFound();

  const nowIso = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ?"
    ).bind(nowIso, tokenId, session.userId),
    c.env.DB.prepare(
      "INSERT INTO audit_logs (id, event_type, username, created_at) VALUES (?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), "api_token_revoked", session.username, nowIso),
  ]);

  return noContent();
});

// ── Groups routes ──────────────────────────────────────────────────────────

app.get("/api/groups", async (c) => {
  const authResult = await requireAuth(c, "read");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const { results } = await c.env.DB.prepare(
    "SELECT id, name, position FROM groups WHERE user_id = ? ORDER BY position ASC"
  )
    .bind(auth.userId)
    .all<{ id: string; name: string; position: number }>();

  return ok(results);
});

app.post("/api/groups", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const { name } = await c.req.json<{ name: string }>();
  if (typeof name !== "string") return err("VALIDATION", "name은 문자열이어야 합니다.");

  const normalizedName = validateGroupName(name);
  if (normalizedName instanceof Response) return normalizedName;

  const count = await c.env.DB.prepare(
    "SELECT COUNT(*) as cnt FROM groups WHERE user_id = ?"
  )
    .bind(auth.userId)
    .first<{ cnt: number }>();
  if ((count?.cnt ?? 0) >= GROUP_MAX_COUNT)
    return err("LIMIT", `그룹은 최대 ${GROUP_MAX_COUNT}개까지 생성할 수 있습니다.`, 422);

  const duplicated = await hasDuplicateGroupName(c.env.DB, auth.userId, normalizedName);
  if (duplicated) return err("CONFLICT", "이미 존재하는 그룹명입니다.", 409);

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const maxPos = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(position), -1) as pos FROM groups WHERE user_id = ?"
  )
    .bind(auth.userId)
    .first<{ pos: number }>();
  const position = (maxPos?.pos ?? -1) + 1;

  await c.env.DB.prepare(
    "INSERT INTO groups (id, user_id, name, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
  )
    .bind(id, auth.userId, normalizedName, position, now, now)
    .run();

  return created({ id, name: normalizedName, position });
});

app.post("/api/groups/reorder", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const body = await c.req.json<{ orderedGroupIds?: unknown }>();
  const orderedGroupIds = body.orderedGroupIds;

  if (
    !Array.isArray(orderedGroupIds) ||
    orderedGroupIds.some((groupId) => typeof groupId !== "string" || groupId.length === 0)
  ) {
    return err("VALIDATION", "orderedGroupIds는 그룹 ID 문자열 배열이어야 합니다.");
  }

  if (new Set(orderedGroupIds).size !== orderedGroupIds.length) {
    return err("VALIDATION", "orderedGroupIds에 중복된 그룹 ID가 포함되어 있습니다.");
  }

  const { results } = await c.env.DB.prepare(
    "SELECT id FROM groups WHERE user_id = ? ORDER BY position ASC"
  )
    .bind(auth.userId)
    .all<{ id: string }>();

  const existingGroupIds = results.map((group) => group.id);
  if (existingGroupIds.length !== orderedGroupIds.length) {
    return err("VALIDATION", "orderedGroupIds는 현재 사용자의 전체 그룹 순서를 모두 포함해야 합니다.");
  }

  const existingGroupIdsSet = new Set(existingGroupIds);
  if (orderedGroupIds.some((groupId) => !existingGroupIdsSet.has(groupId))) {
    return err("VALIDATION", "orderedGroupIds에 유효하지 않은 그룹 ID가 포함되어 있습니다.");
  }

  const now = new Date().toISOString();
  await c.env.DB.batch(
    orderedGroupIds.map((groupId, index) => (
      c.env.DB.prepare(
        "UPDATE groups SET position = ?, updated_at = ? WHERE id = ? AND user_id = ?"
      ).bind(index, now, groupId, auth.userId)
    ))
  );

  return ok({ orderedGroupIds });
});

app.put("/api/groups/:id", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const groupId = c.req.param("id");
  if (!groupId) return notFound();

  const group = await findOwnedGroup(c.env.DB, auth.userId, groupId);
  if (!group) return notFound();
  if (group.name === DEFAULT_GROUP_NAME) {
    return err("FORBIDDEN", "기본 그룹(미분류)은 이름을 변경할 수 없습니다.", 403);
  }

  const { name } = await c.req.json<{ name: string }>();
  if (typeof name !== "string") return err("VALIDATION", "name은 문자열이어야 합니다.");

  const normalizedName = validateGroupName(name);
  if (normalizedName instanceof Response) return normalizedName;

  const duplicated = await hasDuplicateGroupName(
    c.env.DB,
    auth.userId,
    normalizedName,
    groupId
  );
  if (duplicated) return err("CONFLICT", "이미 존재하는 그룹명입니다.", 409);

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    "UPDATE groups SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?"
  )
    .bind(normalizedName, now, groupId, auth.userId)
    .run();

  return ok({ id: groupId, name: normalizedName, position: group.position });
});

app.delete("/api/groups/:id", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const groupId = c.req.param("id");
  if (!groupId) return notFound();

  const group = await findOwnedGroup(c.env.DB, auth.userId, groupId);

  if (!group) return notFound();
  if (group.name === DEFAULT_GROUP_NAME)
    return err("FORBIDDEN", "기본 그룹(미분류)은 삭제할 수 없습니다.", 403);

  const defaultGroupId = await getDefaultGroupId(c.env.DB, auth.userId);

  if (defaultGroupId) {
    await c.env.DB.prepare(
      "UPDATE pages SET group_id = ? WHERE group_id = ? AND user_id = ? AND deleted_at IS NULL"
    )
      .bind(defaultGroupId, groupId, auth.userId)
      .run();
  }

  await c.env.DB.prepare(
    "UPDATE users SET startup_group_id = NULL WHERE id = ? AND startup_group_id = ?"
  )
    .bind(auth.userId, groupId)
    .run();

  await c.env.DB.prepare("DELETE FROM groups WHERE id = ? AND user_id = ?")
    .bind(groupId, auth.userId)
    .run();

  return noContent();
});

// ── Notes routes ───────────────────────────────────────────────────────────

function validateNoteTitle(title: string) {
  const normalizedTitle = title.trim();

  if (normalizedTitle.length < 1 || normalizedTitle.length > NOTE_TITLE_MAX_LENGTH) {
    return err("VALIDATION", `제목은 1~${NOTE_TITLE_MAX_LENGTH}자여야 합니다.`);
  }

  return normalizedTitle;
}

function validateNoteContent(content: string) {
  if (content.length > NOTE_CONTENT_MAX_LENGTH) {
    return err("VALIDATION", `본문은 ${NOTE_CONTENT_MAX_LENGTH}자 이하여야 합니다.`);
  }

  return content;
}

function validateShareExpiresAt(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    return err("VALIDATION", "expires_at은 ISO 날짜 문자열이어야 합니다.");
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return err("VALIDATION", "expires_at은 유효한 ISO 날짜 문자열이어야 합니다.");
  }

  return date.toISOString();
}

async function resolveOwnedGroupId(
  db: D1Database,
  userId: string,
  groupId: string | null
) {
  if (groupId === null) return null;

  const group = await findOwnedGroup(db, userId, groupId);

  return group?.id ?? false;
}

async function resolveNoteGroupId(
  db: D1Database,
  userId: string,
  groupId: string | null
) {
  if (groupId === null) {
    const defaultGroupId = await getDefaultGroupId(db, userId);
    return defaultGroupId ?? false;
  }

  return resolveOwnedGroupId(db, userId, groupId);
}

app.get("/api/notes", async (c) => {
  const authResult = await requireAuth(c, "read");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const groupId = c.req.query("group_id");
  const trashed = c.req.query("trashed");
  const searchQuery = c.req.query("q")?.trim() ?? "";
  const trashedOnly = trashed === "only";

  if (trashed !== undefined && trashed !== "only") {
    return err("VALIDATION", "trashed는 only만 지원합니다.");
  }

  if (trashedOnly && groupId) {
    return err("VALIDATION", "휴지통 목록에는 group_id를 함께 사용할 수 없습니다.");
  }

  const conditions: string[] = ["user_id = ?"];
  const bindings: (string | number)[] = [auth.userId];
  let orderBy = "ORDER BY sort_order ASC";

  if (trashedOnly) {
    conditions.push("deleted_at IS NOT NULL");
    orderBy = "ORDER BY deleted_at DESC, sort_order ASC";
  } else {
    conditions.push("deleted_at IS NULL");
    if (groupId) {
      const ownedGroupId = await resolveOwnedGroupId(c.env.DB, auth.userId, groupId);
      if (ownedGroupId === false) return forbidden();
      conditions.push("group_id = ?");
      bindings.push(groupId);
    }
  }

  if (searchQuery.length > 0) {
    const pattern = `%${escapeLikeQuery(searchQuery)}%`;
    conditions.push(
      "(LOWER(title) LIKE LOWER(?) ESCAPE '\\' OR LOWER(content) LIKE LOWER(?) ESCAPE '\\')"
    );
    bindings.push(pattern, pattern);
  }

  const query = c.env.DB.prepare(
    `SELECT id, title, content, group_id, sort_order, updated_at, deleted_at FROM pages WHERE ${conditions.join(" AND ")} ${orderBy}`
  ).bind(...bindings);

  const { results } = await query.all();
  return ok(results);
});

app.post("/api/notes", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const body = await c.req.json<{
    title?: string;
    content?: string;
    group_id?: string;
  }>();

  if (typeof body.title !== "string") {
    return err("VALIDATION", "title은 문자열이어야 합니다.");
  }
  if (body.content !== undefined && typeof body.content !== "string") {
    return err("VALIDATION", "content는 문자열이어야 합니다.");
  }
  if (body.group_id !== undefined && typeof body.group_id !== "string") {
    return err("VALIDATION", "group_id는 문자열이어야 합니다.");
  }

  const title = validateNoteTitle(body.title);
  if (title instanceof Response) return title;

  const content = validateNoteContent(body.content ?? "");
  if (content instanceof Response) return content;

  const resolvedGroupId = await resolveNoteGroupId(
    c.env.DB,
    auth.userId,
    body.group_id ?? null
  );
  if (resolvedGroupId === false) return forbidden();

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const maxOrder = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), -1) as ord FROM pages WHERE user_id = ? AND deleted_at IS NULL"
  )
    .bind(auth.userId)
    .first<{ ord: number }>();
  const sort_order = (maxOrder?.ord ?? -1) + 1;

  await c.env.DB.prepare(
    "INSERT INTO pages (id, user_id, group_id, title, content, sort_order, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)"
  )
    .bind(id, auth.userId, resolvedGroupId, title, content, sort_order, now, now)
    .run();

  return created({
    id,
    title,
    content,
    group_id: resolvedGroupId,
    sort_order,
    updated_at: now,
    deleted_at: null,
  });
});

app.post("/api/notes/reorder", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const body = await c.req.json<{ orderedNoteIds?: unknown; scope?: unknown }>();
  const orderedNoteIds = body.orderedNoteIds;
  const scope = body.scope;

  if (
    !Array.isArray(orderedNoteIds) ||
    orderedNoteIds.some((noteId) => typeof noteId !== "string" || noteId.length === 0)
  ) {
    return err("VALIDATION", "orderedNoteIds는 노트 ID 문자열 배열이어야 합니다.");
  }

  if (new Set(orderedNoteIds).size !== orderedNoteIds.length) {
    return err("VALIDATION", "orderedNoteIds에 중복된 노트 ID가 포함되어 있습니다.");
  }

  const { results } = await c.env.DB.prepare(
    "SELECT id, group_id FROM pages WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC"
  )
    .bind(auth.userId)
    .all<{ id: string; group_id: string | null }>();

  let nextOrderedNoteIds: string[];

  if (scope === undefined) {
    const existingNoteIds = results.map((note) => note.id);

    if (existingNoteIds.length !== orderedNoteIds.length) {
      return err("VALIDATION", "orderedNoteIds는 현재 사용자의 전체 노트 순서를 포함해야 합니다.");
    }

    const existingNoteIdsSet = new Set(existingNoteIds);
    if (orderedNoteIds.some((noteId) => !existingNoteIdsSet.has(noteId))) {
      return err("VALIDATION", "orderedNoteIds에 유효하지 않은 노트 ID가 포함되어 있습니다.");
    }

    nextOrderedNoteIds = orderedNoteIds;
  } else {
    if (
      typeof scope !== "object" ||
      scope === null ||
      !("type" in scope) ||
      !("group_id" in scope) ||
      scope.type !== "group" ||
      typeof scope.group_id !== "string" ||
      scope.group_id.length === 0
    ) {
      return err("VALIDATION", "scope는 { type: \"group\", group_id: string } 형태여야 합니다.");
    }

    const ownedGroupId = await resolveOwnedGroupId(c.env.DB, auth.userId, scope.group_id);
    if (ownedGroupId === false) return forbidden();

    const existingGroupNoteIds = results
      .filter((note) => note.group_id === ownedGroupId)
      .map((note) => note.id);

    if (existingGroupNoteIds.length !== orderedNoteIds.length) {
      return err("VALIDATION", "orderedNoteIds는 선택한 그룹의 현재 노트 순서를 모두 포함해야 합니다.");
    }

    const existingGroupNoteIdsSet = new Set(existingGroupNoteIds);
    if (orderedNoteIds.some((noteId) => !existingGroupNoteIdsSet.has(noteId))) {
      return err("VALIDATION", "orderedNoteIds에 선택한 그룹 바깥 노트가 포함되어 있습니다.");
    }

    let groupNoteIndex = 0;
    nextOrderedNoteIds = results.map((note) => (
      note.group_id === ownedGroupId ? orderedNoteIds[groupNoteIndex++] : note.id
    ));
  }

  if (nextOrderedNoteIds.length > 0) {
    await c.env.DB.batch(
      nextOrderedNoteIds.map((noteId, index) =>
        c.env.DB.prepare(
          "UPDATE pages SET sort_order = ? WHERE id = ? AND user_id = ?"
        ).bind(index, noteId, auth.userId)
      )
    );
  }

  return ok(scope === undefined ? { orderedNoteIds } : { orderedNoteIds, scope });
});

app.get("/api/notes/:id", async (c) => {
  const authResult = await requireAuth(c, "read");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;
  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);

  if (!note) return notFound();
  return ok(note);
});

const updateNoteHandler = async (c: Context<{ Bindings: Env }>) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;
  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);
  if (!note) return notFound();
  if (note.deleted_at !== null) {
    return err("CONFLICT", "휴지통 노트는 수정할 수 없습니다.", 409);
  }

  const body = await c.req.json<{
    title?: string;
    content?: string;
    group_id?: string | null;
    updated_at?: string;
    force?: boolean;
  }>();

  const fields: string[] = [];
  const values: (string | number | null)[] = [];

  if (body.title !== undefined && typeof body.title !== "string") {
    return err("VALIDATION", "title은 문자열이어야 합니다.");
  }
  if (body.content !== undefined && typeof body.content !== "string") {
    return err("VALIDATION", "content는 문자열이어야 합니다.");
  }
  if (body.group_id !== undefined && body.group_id !== null && typeof body.group_id !== "string") {
    return err("VALIDATION", "group_id는 문자열이어야 합니다.");
  }
  if (body.updated_at !== undefined && typeof body.updated_at !== "string") {
    return err("VALIDATION", "updated_at은 문자열이어야 합니다.");
  }
  if (body.force !== undefined && typeof body.force !== "boolean") {
    return err("VALIDATION", "force는 불리언이어야 합니다.");
  }

  if (body.updated_at !== undefined && body.updated_at !== note.updated_at && body.force !== true) {
    return Response.json({
      error: {
        code: "CONFLICT",
        message: "다른 세션에서 먼저 저장되어 충돌이 발생했습니다.",
      },
      data: note,
    }, { status: 409 });
  }

  if (body.title !== undefined) {
    const title = validateNoteTitle(body.title);
    if (title instanceof Response) return title;
    fields.push("title = ?");
    values.push(title);
  }
  if (body.content !== undefined) {
    const content = validateNoteContent(body.content);
    if (content instanceof Response) return content;
    fields.push("content = ?");
    values.push(content);
  }
  if (body.group_id !== undefined) {
    const resolvedGroupId = await resolveNoteGroupId(c.env.DB, auth.userId, body.group_id);
    if (resolvedGroupId === false) return forbidden();
    values.push(resolvedGroupId);
    fields.push("group_id = ?");
  }

  if (fields.length === 0) return err("VALIDATION", "수정할 필드가 없습니다.");

  const now = new Date().toISOString();
  fields.push("updated_at = ?");
  values.push(now);
  values.push(noteId);
  values.push(auth.userId);

  await c.env.DB.prepare(
    `UPDATE pages SET ${fields.join(", ")} WHERE id = ? AND user_id = ?`
  )
    .bind(...values)
    .run();

  const updated = await c.env.DB.prepare(
    "SELECT id, title, content, group_id, sort_order, updated_at, deleted_at FROM pages WHERE id = ? AND user_id = ?"
  )
    .bind(noteId, auth.userId)
    .first();

  return ok(updated);
};

app.patch("/api/notes/:id", updateNoteHandler);
app.put("/api/notes/:id", updateNoteHandler);

app.patch("/api/notes/:id/group", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;

  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);
  if (!note) return notFound();
  if (note.deleted_at !== null) {
    return err("CONFLICT", "휴지통 노트는 그룹을 바꿀 수 없습니다.", 409);
  }

  const { group_id } = await c.req.json<{ group_id?: string | null }>();
  if (group_id === undefined) return err("VALIDATION", "group_id를 입력하세요.");
  if (group_id !== null && typeof group_id !== "string") {
    return err("VALIDATION", "group_id는 문자열이어야 합니다.");
  }

  const resolvedGroupId = await resolveNoteGroupId(c.env.DB, auth.userId, group_id);
  if (resolvedGroupId === false) return forbidden();

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    "UPDATE pages SET group_id = ?, updated_at = ? WHERE id = ? AND user_id = ?"
  )
    .bind(resolvedGroupId, now, noteId, auth.userId)
    .run();

  const updated = await c.env.DB.prepare(
    "SELECT id, title, content, group_id, sort_order, updated_at, deleted_at FROM pages WHERE id = ? AND user_id = ?"
  )
    .bind(noteId, auth.userId)
    .first();

  return ok(updated);
});

app.delete("/api/notes/:id", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;
  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);
  if (!note) return notFound();
  if (note.deleted_at !== null) {
    return noContent();
  }

  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE pages SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(now, now, noteId, auth.userId),
    c.env.DB.prepare("UPDATE users SET startup_note_id = NULL WHERE id = ? AND startup_note_id = ?")
      .bind(auth.userId, noteId),
  ]);
  await deactivateShareToken(c.env.DB, noteId);

  return noContent();
});

app.post("/api/notes/:id/restore", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;
  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);
  if (!note) return notFound();
  if (note.deleted_at === null) {
    return err("CONFLICT", "휴지통에 있는 노트만 복원할 수 있습니다.", 409);
  }

  let restoredGroupId = note.group_id;
  if (restoredGroupId !== null) {
    const ownedGroupId = await resolveOwnedGroupId(c.env.DB, auth.userId, restoredGroupId);
    restoredGroupId = ownedGroupId === false
      ? await getDefaultGroupId(c.env.DB, auth.userId)
      : ownedGroupId;
  } else {
    restoredGroupId = await getDefaultGroupId(c.env.DB, auth.userId);
  }

  const maxOrder = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), -1) as ord FROM pages WHERE user_id = ? AND deleted_at IS NULL"
  )
    .bind(auth.userId)
    .first<{ ord: number }>();
  const sortOrder = (maxOrder?.ord ?? -1) + 1;
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    "UPDATE pages SET group_id = ?, sort_order = ?, deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?"
  )
    .bind(restoredGroupId, sortOrder, now, noteId, auth.userId)
    .run();

  const restored = await findOwnedNote(c.env.DB, auth.userId, noteId);
  return ok(restored);
});

app.delete("/api/notes/:id/permanent", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;
  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);
  if (!note) return notFound();
  if (note.deleted_at === null) {
    return err("CONFLICT", "휴지통에 있는 노트만 영구 삭제할 수 있습니다.", 409);
  }

  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET startup_note_id = NULL WHERE id = ? AND startup_note_id = ?")
      .bind(auth.userId, noteId),
    c.env.DB.prepare("DELETE FROM pages WHERE id = ? AND user_id = ?")
      .bind(noteId, auth.userId),
  ]);

  return noContent();
});

// ── Note sharing routes ──────────────────────────────────────────────────

// 공유 활성화/갱신
app.post("/api/notes/:id/share", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;
  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  // 노트 소유권 확인
  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);
  if (!note) return notFound();
  if (note.deleted_at !== null) {
    return err("CONFLICT", "휴지통 노트는 공유할 수 없습니다.", 409);
  }

  const body = await c.req.json<{ expires_at?: unknown }>();
  const expiresAt = validateShareExpiresAt(body.expires_at);
  if (expiresAt instanceof Response) return expiresAt;

  const shareToken = await upsertShareToken(c.env.DB, noteId, expiresAt);
  // 만료된 토큰도 포함하여 정보 조회
  const shareInfo = await getShareTokenForNote(c.env.DB, noteId, true);

  // shareInfo가 null인 경우 기본값 사용 (이론상 발생하지 않아야 함)
  const isActive = shareInfo?.isActive ?? true;
  const expiresAtValue = shareInfo?.expiresAt ?? expiresAt;
  const accessCount = shareInfo?.accessCount ?? 0;

  return ok({
    share_token: shareToken,
    is_active: isActive,
    expires_at: expiresAtValue,
    access_count: accessCount,
    share_url: `/shared/${shareToken}`,
  });
});

// 공유 비활성화
app.delete("/api/notes/:id/share", async (c) => {
  const authResult = await requireAuth(c, "write");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;
  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);
  if (!note) return notFound();

  await deactivateShareToken(c.env.DB, noteId);
  return noContent();
});

// 공유 상태 조회
app.get("/api/notes/:id/share", async (c) => {
  const authResult = await requireAuth(c, "read");
  if (!authResult.ok) return authResult.response;
  const { auth } = authResult;
  const noteId = c.req.param("id");
  if (!noteId) return notFound();

  const note = await findOwnedNote(c.env.DB, auth.userId, noteId);
  if (!note) return notFound();
  if (note.deleted_at !== null) {
    return ok({
      is_active: false,
      share_token: null,
      expires_at: null,
      access_count: 0,
      share_url: null,
    });
  }

  const shareInfo = await getShareTokenForNote(c.env.DB, noteId);
  if (!shareInfo) {
    return ok({
      is_active: false,
      share_token: null,
      expires_at: null,
      access_count: 0,
      share_url: null,
    });
  }

  return ok({
    share_token: shareInfo.shareToken,
    is_active: shareInfo.isActive,
    expires_at: shareInfo.expiresAt,
    access_count: shareInfo.accessCount,
    share_url: `/shared/${shareInfo.shareToken}`,
  });
});

// 공유된 노트 읽기 (인증 불필요)
app.get("/api/shared/:shareToken", async (c) => {
  const shareToken = c.req.param("shareToken");
  if (!shareToken) return notFound();

  const validation = await validateShareToken(c.env.DB, shareToken);
  if (!validation) return notFound();

  const note = await c.env.DB.prepare(
    "SELECT title, content, updated_at FROM pages WHERE id = ? AND deleted_at IS NULL"
  )
    .bind(validation.noteId)
    .first();
  if (!note) return notFound();

  // 응답 지연은 피하되 Workers 런타임이 카운터 갱신을 보장하도록 등록한다.
  c.executionCtx.waitUntil(incrementAccessCount(c.env.DB, shareToken).catch(() => {}));

  return ok({
    ...note,
    shared: true,
  });
});

// ── Public LLM & API documentation routes ──────────────────────────────────

function resolveRequestOrigin(url: string): string {
  return new URL(url).origin;
}

const PUBLIC_DOCS_CACHE_CONTROL = "public, max-age=300";

app.get("/api/openapi.json", (c) => {
  const spec = buildOpenApiSpec(resolveRequestOrigin(c.req.url));
  return new Response(JSON.stringify(spec, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": PUBLIC_DOCS_CACHE_CONTROL,
      "Access-Control-Allow-Origin": "*",
    },
  });
});

app.get("/api/docs.md", (c) => {
  const markdown = buildMarkdownApiDocs(resolveRequestOrigin(c.req.url));
  return new Response(markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": PUBLIC_DOCS_CACHE_CONTROL,
      "Access-Control-Allow-Origin": "*",
      Link: "</api/openapi.json>; rel=\"describedby\"",
    },
  });
});

app.get("/llms.txt", (c) => {
  const llmsTxt = buildLlmsTxt(resolveRequestOrigin(c.req.url));
  return new Response(llmsTxt, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": PUBLIC_DOCS_CACHE_CONTROL,
      "Access-Control-Allow-Origin": "*",
      Link: "</api/docs.md>; rel=\"describedby\", </api/openapi.json>; rel=\"alternate\"",
    },
  });
});

// 알 수 없는 /api/* 경로가 SPA index.html로 떨어지지 않도록 JSON 404 반환
app.all("/api/*", () => err("NOT_FOUND", "요청한 API 경로를 찾을 수 없습니다.", 404));

// ── SPA fallback: 정적 파일 서빙 (React 클라이언트 라우팅 포함) ─────────────
// ASSETS 바인딩은 wrangler v4+ 또는 운영 환경에서만 주입됨
app.all("*", async (c) => {
  if (!c.env.ASSETS) return c.notFound();
  const res = await c.env.ASSETS.fetch(c.req.raw);
  if (res.status !== 404) return res;
  // 정적 파일이 없으면 index.html 반환 (SPA 라우팅)
  const url = new URL(c.req.url);
  url.pathname = "/";
  const htmlRes = await c.env.ASSETS.fetch(new Request(url.toString(), c.req.raw));
  const headers = new Headers(htmlRes.headers);
  headers.set("Cache-Control", "no-cache");
  return new Response(htmlRes.body, {
    status: htmlRes.status,
    statusText: htmlRes.statusText,
    headers,
  });
});

// ── Workers export ─────────────────────────────────────────────────────────
export default app;
