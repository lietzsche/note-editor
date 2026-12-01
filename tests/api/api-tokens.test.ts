import { SELF, env } from "cloudflare:test";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { Env } from "../../functions/api/_lib/types";

declare module "cloudflare:test" {
  interface ProvidedEnv extends Env {}
}

const BASE = "http://example.com";

async function setupSchema() {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      password_reset_required INTEGER NOT NULL DEFAULT 0,
      startup_note_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      startup_group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, name)
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS login_attempts (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      attempted_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      username TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS share_tokens (
      note_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      share_token TEXT NOT NULL PRIMARY KEY,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT,
      access_count INTEGER NOT NULL DEFAULT 0,
      UNIQUE(note_id)
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_prefix TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL DEFAULT 'read,write',
      last_used_at TEXT,
      expires_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`),
  ]);
}

async function cleanDb() {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM api_tokens"),
    env.DB.prepare("DELETE FROM share_tokens"),
    env.DB.prepare("DELETE FROM audit_logs"),
    env.DB.prepare("DELETE FROM login_attempts"),
    env.DB.prepare("DELETE FROM sessions"),
    env.DB.prepare("DELETE FROM pages"),
    env.DB.prepare("DELETE FROM groups"),
    env.DB.prepare("DELETE FROM users"),
  ]);
}

function extractCookie(res: Response): string {
  return res.headers.get("set-cookie") ?? "";
}

async function signupUser(username: string, password = "password123") {
  const res = await SELF.fetch(`${BASE}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { data: { userId: string; username: string } };
  return {
    cookie: extractCookie(res),
    userId: body.data.userId,
    username: body.data.username,
  };
}

async function createToken(
  cookie: string,
  payload: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
) {
  return SELF.fetch(`${BASE}/api/tokens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  });
}

function bearerHeaders(token: string, json = false): Record<string, string> {
  return json
    ? {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    }
    : {
      Authorization: `Bearer ${token}`,
    };
}

beforeAll(async () => {
  await setupSchema();
});

beforeEach(async () => {
  await cleanDb();
});

describe("API 토큰 관리 (/api/tokens)", () => {
  it("토큰 생성(기본 스코프, 읽기 전용, 만료일), 목록 조회(원본/해시 미노출), 폐기를 처리한다", async () => {
    const alice = await signupUser("alice");

    // 1. 기본 스코프 생성
    const createRes = await createToken(alice.cookie, { name: "  Claude Desktop  " });
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as {
      data: {
        id: string;
        name: string;
        token: string;
        token_prefix: string;
        scopes: string[];
        last_used_at: string | null;
        expires_at: string | null;
        created_at: string;
      };
    };

    expect(createdBody.data.name).toBe("Claude Desktop");
    expect(createdBody.data.token).toMatch(/^ne_[0-9a-f]{64}$/);
    expect(createdBody.data.token_prefix).toBe(createdBody.data.token.slice(0, 10));
    expect(createdBody.data.scopes).toEqual(["read", "write"]);
    expect(createdBody.data.last_used_at).toBeNull();
    expect(createdBody.data.expires_at).toBeNull();

    // 2. 읽기 전용 + 만료일 지정 생성
    const readOnlyRes = await createToken(alice.cookie, {
      name: "Read Only Bot",
      scopes: ["read"],
      expires_in_days: 30,
    });
    expect(readOnlyRes.status).toBe(201);
    const readOnlyBody = (await readOnlyRes.json()) as {
      data: { id: string; scopes: string[]; expires_at: string | null; token: string };
    };
    expect(readOnlyBody.data.scopes).toEqual(["read"]);
    expect(readOnlyBody.data.expires_at).not.toBeNull();
    expect(new Date(readOnlyBody.data.expires_at!).getTime()).toBeGreaterThan(Date.now());

    // 3. 목록 조회 시 token 원본과 token_hash가 노출되지 않음
    const listRes = await SELF.fetch(`${BASE}/api/tokens`, {
      headers: { Cookie: alice.cookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      data: Array<Record<string, unknown>>;
    };
    expect(listBody.data).toHaveLength(2);
    for (const item of listBody.data) {
      expect(item).not.toHaveProperty("token");
      expect(item).not.toHaveProperty("token_hash");
      expect(typeof item.token_prefix).toBe("string");
    }

    // 4. 토큰 폐기 (204)
    const revokeRes = await SELF.fetch(`${BASE}/api/tokens/${createdBody.data.id}`, {
      method: "DELETE",
      headers: { Cookie: alice.cookie },
    });
    expect(revokeRes.status).toBe(204);

    // 폐기 후 목록에서 제거됨
    const listAfterRevoke = await SELF.fetch(`${BASE}/api/tokens`, {
      headers: { Cookie: alice.cookie },
    });
    const listAfterBody = (await listAfterRevoke.json()) as { data: Array<{ id: string }> };
    expect(listAfterBody.data.map((t) => t.id)).toEqual([readOnlyBody.data.id]);

    // 폐기된 토큰으로 API 호출 시 401
    const revokedCall = await SELF.fetch(`${BASE}/api/notes`, {
      headers: bearerHeaders(createdBody.data.token),
    });
    expect(revokedCall.status).toBe(401);

    // 감사 로그 기록 확인
    const auditRows = await env.DB.prepare(
      "SELECT event_type FROM audit_logs WHERE username = ? ORDER BY created_at ASC"
    )
      .bind("alice")
      .all<{ event_type: string }>();
    expect(auditRows.results.map((r) => r.event_type)).toEqual([
      "api_token_created",
      "api_token_created",
      "api_token_revoked",
    ]);
  });

  it("유효성 검사와 최대 20개 제한을 적용하고 타 사용자 토큰 폐기를 차단한다", async () => {
    const alice = await signupUser("alice");
    const bob = await signupUser("bob");

    // 잘못된 입력값들
    const invalidPayloads = [
      { name: "   " },
      { name: "a".repeat(61) },
      { name: 123 },
      { name: "bad-scope", scopes: [] },
      { name: "bad-scope-2", scopes: ["admin"] },
      { name: "bad-days-0", expires_in_days: 0 },
      { name: "bad-days-366", expires_in_days: 366 },
      { name: "bad-days-float", expires_in_days: 3.5 },
      { name: "bad-days-str", expires_in_days: "30" },
    ];

    for (const payload of invalidPayloads) {
      const res = await createToken(alice.cookie, payload);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("VALIDATION");
    }

    // 20개까지 생성 가능
    let firstTokenId = "";
    for (let i = 1; i <= 20; i += 1) {
      const res = await createToken(alice.cookie, { name: `Token ${i}` });
      expect(res.status).toBe(201);
      if (i === 1) {
        const body = (await res.json()) as { data: { id: string } };
        firstTokenId = body.data.id;
      }
    }

    // 21번째는 422 LIMIT
    const limitRes = await createToken(alice.cookie, { name: "Token 21" });
    expect(limitRes.status).toBe(422);
    const limitBody = (await limitRes.json()) as { error: { code: string } };
    expect(limitBody.error.code).toBe("LIMIT");

    // 다른 사용자(bob)가 alice의 토큰을 폐기하려 하면 404
    const crossRevoke = await SELF.fetch(`${BASE}/api/tokens/${firstTokenId}`, {
      method: "DELETE",
      headers: { Cookie: bob.cookie },
    });
    expect(crossRevoke.status).toBe(404);

    // alice가 1개 폐기하면 다시 생성 가능
    const revokeRes = await SELF.fetch(`${BASE}/api/tokens/${firstTokenId}`, {
      method: "DELETE",
      headers: { Cookie: alice.cookie },
    });
    expect(revokeRes.status).toBe(204);

    const retryRes = await createToken(alice.cookie, { name: "Token 21 Retry" });
    expect(retryRes.status).toBe(201);
  });
});

describe("Bearer 토큰 인증으로 전체 CRUD 및 검색", () => {
  it("GET /api/auth/me 및 그룹/노트/공유 전체 CRUD를 Bearer 토큰으로 수행한다", async () => {
    const alice = await signupUser("alice");
    const tokenRes = await createToken(alice.cookie, { name: "Full Access" });
    const { data: tokenData } = (await tokenRes.json()) as {
      data: { token: string };
    };
    const token = tokenData.token;

    // 1. GET /api/auth/me (Bearer)
    const meRes = await SELF.fetch(`${BASE}/api/auth/me`, {
      headers: bearerHeaders(token),
    });
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as {
      data: { userId: string; username: string; authType: string; scopes: string[] };
    };
    expect(meBody.data).toEqual({
      userId: alice.userId,
      username: "alice",
      authType: "api_token",
      scopes: ["read", "write"],
    });

    // 2. 그룹 CRUD
    const createGroupRes = await SELF.fetch(`${BASE}/api/groups`, {
      method: "POST",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({ name: "업무" }),
    });
    expect(createGroupRes.status).toBe(201);
    const { data: group } = (await createGroupRes.json()) as {
      data: { id: string; name: string };
    };

    const listGroupsRes = await SELF.fetch(`${BASE}/api/groups`, {
      headers: bearerHeaders(token),
    });
    expect(listGroupsRes.status).toBe(200);
    const { data: groups } = (await listGroupsRes.json()) as {
      data: Array<{ id: string; name: string }>;
    };
    expect(groups.some((g) => g.id === group.id && g.name === "업무")).toBe(true);

    const renameGroupRes = await SELF.fetch(`${BASE}/api/groups/${group.id}`, {
      method: "PUT",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({ name: "프로젝트" }),
    });
    expect(renameGroupRes.status).toBe(200);

    // 3. 노트 생성/조회/수정(충돌 + force)/그룹 이동/공유/삭제/복원/영구삭제
    const createNoteRes = await SELF.fetch(`${BASE}/api/notes`, {
      method: "POST",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({
        title: "API 테스트 노트",
        content: "초기 본문",
        group_id: group.id,
      }),
    });
    expect(createNoteRes.status).toBe(201);
    const { data: note } = (await createNoteRes.json()) as {
      data: { id: string; title: string; content: string; updated_at: string; group_id: string };
    };

    const getNoteRes = await SELF.fetch(`${BASE}/api/notes/${note.id}`, {
      headers: bearerHeaders(token),
    });
    expect(getNoteRes.status).toBe(200);

    // 낙관적 동시성 충돌(409)
    const conflictRes = await SELF.fetch(`${BASE}/api/notes/${note.id}`, {
      method: "PATCH",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({
        content: "충돌 본문",
        updated_at: "2000-01-01T00:00:00.000Z",
      }),
    });
    expect(conflictRes.status).toBe(409);

    // force: true로 강제 저장
    const forceRes = await SELF.fetch(`${BASE}/api/notes/${note.id}`, {
      method: "PATCH",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({
        content: "강제 저장 본문",
        updated_at: "2000-01-01T00:00:00.000Z",
        force: true,
      }),
    });
    expect(forceRes.status).toBe(200);
    const { data: updatedNote } = (await forceRes.json()) as {
      data: { content: string };
    };
    expect(updatedNote.content).toBe("강제 저장 본문");

    // 그룹 이동 (null -> 기본 그룹)
    const moveGroupRes = await SELF.fetch(`${BASE}/api/notes/${note.id}/group`, {
      method: "PATCH",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({ group_id: null }),
    });
    expect(moveGroupRes.status).toBe(200);

    // 공유 활성화 -> 조회 -> 비활성화
    const shareActivateRes = await SELF.fetch(`${BASE}/api/notes/${note.id}/share`, {
      method: "POST",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({}),
    });
    expect(shareActivateRes.status).toBe(200);

    const shareStatusRes = await SELF.fetch(`${BASE}/api/notes/${note.id}/share`, {
      headers: bearerHeaders(token),
    });
    expect(shareStatusRes.status).toBe(200);
    const { data: shareStatus } = (await shareStatusRes.json()) as {
      data: { is_active: boolean };
    };
    expect(shareStatus.is_active).toBe(true);

    const shareDeactivateRes = await SELF.fetch(`${BASE}/api/notes/${note.id}/share`, {
      method: "DELETE",
      headers: bearerHeaders(token),
    });
    expect(shareDeactivateRes.status).toBe(204);

    // 소프트 삭제 -> 복원 -> 다시 삭제 -> 영구 삭제
    const softDeleteRes = await SELF.fetch(`${BASE}/api/notes/${note.id}`, {
      method: "DELETE",
      headers: bearerHeaders(token),
    });
    expect(softDeleteRes.status).toBe(204);

    const restoreRes = await SELF.fetch(`${BASE}/api/notes/${note.id}/restore`, {
      method: "POST",
      headers: bearerHeaders(token),
    });
    expect(restoreRes.status).toBe(200);

    await SELF.fetch(`${BASE}/api/notes/${note.id}`, {
      method: "DELETE",
      headers: bearerHeaders(token),
    });
    const permDeleteRes = await SELF.fetch(`${BASE}/api/notes/${note.id}/permanent`, {
      method: "DELETE",
      headers: bearerHeaders(token),
    });
    expect(permDeleteRes.status).toBe(204);

    // 그룹 삭제
    const deleteGroupRes = await SELF.fetch(`${BASE}/api/groups/${group.id}`, {
      method: "DELETE",
      headers: bearerHeaders(token),
    });
    expect(deleteGroupRes.status).toBe(204);
  });

  it("GET /api/notes?q= 검색은 대소문자를 구분하지 않고 group_id와 조합되며 %/_ 와일드카드를 이스케이프한다", async () => {
    const alice = await signupUser("alice");
    const tokenRes = await createToken(alice.cookie, { name: "Search Token" });
    const { data: tokenData } = (await tokenRes.json()) as { data: { token: string } };
    const token = tokenData.token;

    const groupRes = await SELF.fetch(`${BASE}/api/groups`, {
      method: "POST",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({ name: "개발" }),
    });
    const { data: devGroup } = (await groupRes.json()) as { data: { id: string } };

    const createNote = (title: string, content: string, groupId?: string) =>
      SELF.fetch(`${BASE}/api/notes`, {
        method: "POST",
        headers: bearerHeaders(token, true),
        body: JSON.stringify({ title, content, ...(groupId ? { group_id: groupId } : {}) }),
      });

    await createNote("Meeting Notes", "Discuss API roadmap", devGroup.id);
    await createNote("할인 안내", "여름 시즌 50% 할인 이벤트");
    await createNote("변수 규칙", "snake_case 네이밍 사용", devGroup.id);
    await createNote("일반 메모", "특수문자 없음");

    // 제목/본문 대소문자 무시 검색
    const q1 = await SELF.fetch(`${BASE}/api/notes?q=${encodeURIComponent("api ROADMAP")}`, {
      headers: bearerHeaders(token),
    });
    expect(q1.status).toBe(200);
    const q1Body = (await q1.json()) as { data: Array<{ title: string }> };
    expect(q1Body.data.map((n) => n.title)).toEqual(["Meeting Notes"]);

    // group_id + q 조합
    const q2 = await SELF.fetch(
      `${BASE}/api/notes?group_id=${encodeURIComponent(devGroup.id)}&q=${encodeURIComponent("MEETING")}`,
      { headers: bearerHeaders(token) }
    );
    const q2Body = (await q2.json()) as { data: Array<{ title: string }> };
    expect(q2Body.data.map((n) => n.title)).toEqual(["Meeting Notes"]);

    // % 리터럴 검색 (전체 노트가 아닌 50% 포함 노트만)
    const qPercent = await SELF.fetch(`${BASE}/api/notes?q=${encodeURIComponent("%")}`, {
      headers: bearerHeaders(token),
    });
    const qPercentBody = (await qPercent.json()) as { data: Array<{ title: string }> };
    expect(qPercentBody.data.map((n) => n.title)).toEqual(["할인 안내"]);

    // _ 리터럴 검색 (전체 노트가 아닌 snake_case 포함 노트만)
    const qUnderscore = await SELF.fetch(`${BASE}/api/notes?q=${encodeURIComponent("_")}`, {
      headers: bearerHeaders(token),
    });
    const qUnderscoreBody = (await qUnderscore.json()) as { data: Array<{ title: string }> };
    expect(qUnderscoreBody.data.map((n) => n.title)).toEqual(["변수 규칙"]);
  });
});

describe("보안 경계 및 권한 격리", () => {
  it("유효한 세션 쿠키와 잘못된 Authorization 헤더가 함께 오면 쿠키로 폴백하지 않고 401을 반환한다", async () => {
    const alice = await signupUser("alice");

    const notesRes = await SELF.fetch(`${BASE}/api/notes`, {
      headers: {
        Cookie: alice.cookie,
        Authorization: "Bearer ne_invalid_token_value",
      },
    });
    expect(notesRes.status).toBe(401);

    const meRes = await SELF.fetch(`${BASE}/api/auth/me`, {
      headers: {
        Cookie: alice.cookie,
        Authorization: "Bearer invalid",
      },
    });
    expect(meRes.status).toBe(401);

    const groupsRes = await SELF.fetch(`${BASE}/api/groups`, {
      headers: {
        Cookie: alice.cookie,
        Authorization: "Basic dXNlcjpwYXNz",
      },
    });
    expect(groupsRes.status).toBe(401);
  });

  it("읽기 전용(read) 토큰은 조회만 가능하고 쓰기 요청 시 403 INSUFFICIENT_SCOPE를 반환한다", async () => {
    const alice = await signupUser("alice");

    // 쿠키로 테스트용 노트 생성
    const noteRes = await SELF.fetch(`${BASE}/api/notes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: alice.cookie,
      },
      body: JSON.stringify({ title: "읽기 테스트", content: "내용" }),
    });
    const { data: note } = (await noteRes.json()) as { data: { id: string } };

    const tokenRes = await createToken(alice.cookie, {
      name: "Read Only",
      scopes: ["read"],
    });
    const { data: tokenData } = (await tokenRes.json()) as { data: { token: string } };
    const readToken = tokenData.token;

    // 조회 성공
    expect((await SELF.fetch(`${BASE}/api/notes`, { headers: bearerHeaders(readToken) })).status).toBe(200);
    expect((await SELF.fetch(`${BASE}/api/notes/${note.id}`, { headers: bearerHeaders(readToken) })).status).toBe(200);
    expect((await SELF.fetch(`${BASE}/api/groups`, { headers: bearerHeaders(readToken) })).status).toBe(200);
    expect((await SELF.fetch(`${BASE}/api/notes/${note.id}/share`, { headers: bearerHeaders(readToken) })).status).toBe(200);

    // 쓰기 작업 차단 (403 INSUFFICIENT_SCOPE)
    const writeAttempts = [
      SELF.fetch(`${BASE}/api/notes`, {
        method: "POST",
        headers: bearerHeaders(readToken, true),
        body: JSON.stringify({ title: "차단됨" }),
      }),
      SELF.fetch(`${BASE}/api/notes/${note.id}`, {
        method: "PATCH",
        headers: bearerHeaders(readToken, true),
        body: JSON.stringify({ title: "수정 차단" }),
      }),
      SELF.fetch(`${BASE}/api/notes/${note.id}`, {
        method: "DELETE",
        headers: bearerHeaders(readToken),
      }),
      SELF.fetch(`${BASE}/api/groups`, {
        method: "POST",
        headers: bearerHeaders(readToken, true),
        body: JSON.stringify({ name: "그룹 차단" }),
      }),
      SELF.fetch(`${BASE}/api/notes/${note.id}/share`, {
        method: "POST",
        headers: bearerHeaders(readToken, true),
        body: JSON.stringify({}),
      }),
    ];

    for (const promise of writeAttempts) {
      const res = await promise;
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("INSUFFICIENT_SCOPE");
    }
  });

  it("유효한 read,write 토큰도 쿠키 전용 엔드포인트(/api/tokens, /api/auth/change-password, /api/admin/users)를 호출할 수 없다", async () => {
    const alice = await signupUser("alice");
    const tokenRes = await createToken(alice.cookie, { name: "RW Token" });
    const { data: tokenData } = (await tokenRes.json()) as { data: { token: string } };
    const token = tokenData.token;

    // /api/tokens -> 403 (Bearer만 보낼 때도, 쿠키와 함께 보낼 때도 403)
    const listTokensBearer = await SELF.fetch(`${BASE}/api/tokens`, {
      headers: bearerHeaders(token),
    });
    expect(listTokensBearer.status).toBe(403);

    const createTokenWithBoth = await createToken(
      alice.cookie,
      { name: "Blocked" },
      { Authorization: `Bearer ${token}` }
    );
    expect(createTokenWithBoth.status).toBe(403);

    // /api/auth/change-password -> 403 (Bearer 단독 및 쿠키+Bearer 모두 차단)
    const changePwRes = await SELF.fetch(`${BASE}/api/auth/change-password`, {
      method: "POST",
      headers: bearerHeaders(token, true),
      body: JSON.stringify({ currentPassword: "password123", newPassword: "newpassword123" }),
    });
    expect(changePwRes.status).toBe(403);

    const changePwWithCookie = await SELF.fetch(`${BASE}/api/auth/change-password`, {
      method: "POST",
      headers: { ...bearerHeaders(token, true), Cookie: alice.cookie },
      body: JSON.stringify({ currentPassword: "password123", newPassword: "newpassword123" }),
    });
    expect(changePwWithCookie.status).toBe(403);

    // /api/auth/startup-note, /api/auth/switch, /api/auth/logout -> 403 (쿠키+Bearer 동시 전송도 차단)
    const startupRes = await SELF.fetch(`${BASE}/api/auth/startup-note`, {
      method: "PUT",
      headers: { ...bearerHeaders(token, true), Cookie: alice.cookie },
      body: JSON.stringify({ noteId: null }),
    });
    expect(startupRes.status).toBe(403);

    const switchRes = await SELF.fetch(`${BASE}/api/auth/switch`, {
      method: "POST",
      headers: { ...bearerHeaders(token, true), Cookie: alice.cookie },
      body: JSON.stringify({ userId: alice.userId }),
    });
    expect(switchRes.status).toBe(403);

    const logoutRes = await SELF.fetch(`${BASE}/api/auth/logout`, {
      method: "POST",
      headers: { ...bearerHeaders(token), Cookie: alice.cookie },
    });
    expect(logoutRes.status).toBe(403);

    // /api/admin/users -> 403 (Bearer 단독 및 쿠키+Bearer 모두 차단)
    const adminRes = await SELF.fetch(`${BASE}/api/admin/users`, {
      headers: bearerHeaders(token),
    });
    expect(adminRes.status).toBe(403);

    const adminWithCookie = await SELF.fetch(`${BASE}/api/admin/users`, {
      headers: { ...bearerHeaders(token), Cookie: alice.cookie },
    });
    expect(adminWithCookie.status).toBe(403);
  });

  it("만료된 토큰은 즉시 401을 반환한다", async () => {
    const alice = await signupUser("alice");
    const tokenRes = await createToken(alice.cookie, {
      name: "Expiring Token",
      expires_in_days: 1,
    });
    const { data: tokenData } = (await tokenRes.json()) as {
      data: { id: string; token: string };
    };

    // DB에서 만료 시각을 과거로 조정
    await env.DB.prepare("UPDATE api_tokens SET expires_at = ? WHERE id = ?")
      .bind("2020-01-01T00:00:00.000Z", tokenData.id)
      .run();

    const res = await SELF.fetch(`${BASE}/api/notes`, {
      headers: bearerHeaders(tokenData.token),
    });
    expect(res.status).toBe(401);
  });

  it("교차 사용자 격리: 사용자 A의 토큰으로 사용자 B의 노트를 조회/수정/삭제할 수 없다", async () => {
    const alice = await signupUser("alice");
    const bob = await signupUser("bob");

    const aliceTokenRes = await createToken(alice.cookie, { name: "Alice Token" });
    const { data: aliceTokenData } = (await aliceTokenRes.json()) as {
      data: { token: string };
    };

    const bobNoteRes = await SELF.fetch(`${BASE}/api/notes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: bob.cookie,
      },
      body: JSON.stringify({ title: "Bob Private Note", content: "Secret" }),
    });
    const { data: bobNote } = (await bobNoteRes.json()) as { data: { id: string } };

    // 조회 404
    const getRes = await SELF.fetch(`${BASE}/api/notes/${bobNote.id}`, {
      headers: bearerHeaders(aliceTokenData.token),
    });
    expect(getRes.status).toBe(404);

    // 수정 404
    const patchRes = await SELF.fetch(`${BASE}/api/notes/${bobNote.id}`, {
      method: "PATCH",
      headers: bearerHeaders(aliceTokenData.token, true),
      body: JSON.stringify({ title: "Hacked" }),
    });
    expect(patchRes.status).toBe(404);

    // 삭제 404
    const deleteRes = await SELF.fetch(`${BASE}/api/notes/${bobNote.id}`, {
      method: "DELETE",
      headers: bearerHeaders(aliceTokenData.token),
    });
    expect(deleteRes.status).toBe(404);

    // 목록 조회에도 Bob의 노트가 노출되지 않음
    const listRes = await SELF.fetch(`${BASE}/api/notes`, {
      headers: bearerHeaders(aliceTokenData.token),
    });
    const { data: aliceNotes } = (await listRes.json()) as { data: Array<{ id: string }> };
    expect(aliceNotes).toHaveLength(0);
  });

  it("외부 브라우저 도구용 CORS: Bearer 호환 엔드포인트는 OPTIONS preflight(204)와 CORS 헤더를 반환하고 쿠키 전용 엔드포인트는 제외한다", async () => {
    const alice = await signupUser("alice");
    const tokenRes = await createToken(alice.cookie, { name: "CORS Token" });
    const { data: tokenData } = (await tokenRes.json()) as { data: { token: string } };

    // OPTIONS preflight on /api/notes
    const preflightRes = await SELF.fetch(`${BASE}/api/notes`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://external-tool.example.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Authorization, Content-Type",
      },
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflightRes.headers.get("access-control-allow-headers")).toContain("Authorization");
    expect(preflightRes.headers.get("access-control-allow-headers")).toContain("Content-Type");
    expect(preflightRes.headers.get("access-control-allow-methods")).toContain("PATCH");

    // GET /api/notes, /api/groups, /api/auth/me with Bearer token include CORS header
    for (const path of ["/api/notes", "/api/groups", "/api/auth/me"]) {
      const res = await SELF.fetch(`${BASE}${path}`, {
        headers: {
          ...bearerHeaders(tokenData.token),
          Origin: "https://external-tool.example.com",
        },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    }

    // 쿠키 전용 /api/tokens에는 CORS 헤더를 열지 않는다
    const tokensRes = await SELF.fetch(`${BASE}/api/tokens`, {
      headers: {
        Cookie: alice.cookie,
        Origin: "https://external-tool.example.com",
      },
    });
    expect(tokensRes.status).toBe(200);
    expect(tokensRes.headers.get("access-control-allow-origin")).toBeNull();
  });
});
