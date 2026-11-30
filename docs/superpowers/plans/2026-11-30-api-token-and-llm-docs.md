# API 토큰 인증 및 LLM 친화 API 명세 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사용자가 개인 API 토큰을 발급·폐기하고, 개발자/LLM이 `Authorization: Bearer <token>`과 공개 API 명세(`/llms.txt`, `/api/docs.md`, `/api/openapi.json`, `/api-docs`)만으로 노트를 조회·검색·작성·수정·삭제할 수 있게 한다.

**Architecture:** D1에 `api_tokens` 테이블(SHA-256 해시 저장)을 추가하고 `functions/api/_lib/apiToken.ts`의 통합 인증 헬퍼(`requireAuth`)로 기존 `/api/notes`, `/api/groups`, `/api/auth/me` 라우트에 Bearer 토큰 인증과 스코프(`read`/`write`) 검증을 적용한다. 공개 명세는 `functions/api/_lib/apiSpec.ts`에서 동적 origin 기반으로 생성하며, 프론트엔드에 `ApiTokenPanel` 모달과 `/api-docs` 페이지를 추가한다.

**Tech Stack:** TypeScript (strict), Hono v4, Cloudflare Workers & D1, Web Crypto API, React 18, React Router v6, Vitest + `@cloudflare/vitest-pool-workers`.

**Spec:** `docs/superpowers/specs/2026-11-30-api-token-and-llm-docs-design.md`

## Global Constraints

- TypeScript strict 준수, 들여쓰기 공백 2칸, 큰따옴표(`"`), 세미콜론(`;`), 재사용 모듈은 named export 우선.
- 보안 토큰 생성은 `crypto.getRandomValues` 사용 (`Math.random` 금지), 토큰 비교는 SHA-256 해시 후 `crypto.subtle.timingSafeEqual` 사용.
- 토큰 원본 문자열은 `POST /api/tokens` 응답에서 단 1회만 반환하고 DB에는 `token_hash`(SHA-256 hex)와 `token_prefix`(앞 10자)만 저장한다.
- `Authorization` 헤더가 존재할 때 유효하지 않으면 쿠키 세션으로 폴백하지 않고 `401 UNAUTHORIZED`를 반환한다.
- 토큰 관리(`/api/tokens*`), 비밀번호 변경(`/api/auth/change-password`), 관리자 API(`/api/admin/*`), 세션 전환/로그아웃(`/api/auth/switch`, `/api/auth/logout`, `/api/auth/startup-note`)은 쿠키 세션 전용이며 API 토큰으로 접근할 수 없다.
- UI는 기존 `src/styles/tokens.css` 디자인 토큰, 다크모드, 한국어 카피, `useModalFocus` 접근성 규칙을 따른다.

## Review Focus

1. **Invalid Bearer header with valid session cookie**: 유효한 세션 쿠키와 잘못된 `Authorization: Bearer bad` 헤더가 동시에 전송될 때 쿠키로 폴백되지 않고 `401` 반환 → Task 2 통합 테스트에서 검증.
2. **Read-only token attempting write operations**: `scopes: ["read"]` 토큰이 `POST/PATCH/DELETE /api/notes*` 또는 `/api/groups*` 호출 시 `403 INSUFFICIENT_SCOPE` 반환 → Task 2 통합 테스트에서 검증.
3. **API token attempting privilege escalation**: `read,write` 토큰이 `/api/tokens`, `/api/auth/change-password`, `/api/admin/*` 호출 시 차단(`401`/`403`) → Task 2 통합 테스트에서 검증.
4. **Revoked or expired token**: 폐기(`DELETE /api/tokens/:id`) 또는 만료된 토큰으로 호출 시 즉시 `401 UNAUTHORIZED` 반환 → Task 2 통합 테스트에서 검증.
5. **SQL LIKE wildcard injection in `?q=` search**: `GET /api/notes?q=%` 또는 `_` 입력 시 전체 노트가 매칭되지 않고 리터럴 문자로만 검색 (`ESCAPE '\\'`) → Task 2 통합 테스트에서 검증.

---

### Task 1: DB Schema, Migration, Types, and API Token Library

**Files:**
- Create: `migrations/0010_api_tokens.sql`
- Modify: `schema.sql`
- Modify: `functions/api/_lib/types.ts`
- Create: `functions/api/_lib/apiToken.ts`
- Test: `tests/apiToken.test.ts`

**Interfaces:**
- Produces in `functions/api/_lib/types.ts`:
  - `export type ApiTokenScope = "read" | "write";`
  - `export type AuthenticatedUser = { userId: string; username: string; authType: "session" | "api_token"; tokenId?: string; scopes: ApiTokenScope[]; };`
  - `export type ApiTokenRecord = { id: string; name: string; token_prefix: string; scopes: ApiTokenScope[]; last_used_at: string | null; expires_at: string | null; created_at: string; };`
- Produces in `functions/api/_lib/apiToken.ts`:
  - `export const API_TOKEN_PREFIX = "ne_";`
  - `export const API_TOKEN_MAX_COUNT = 20;`
  - `export const API_TOKEN_NAME_MAX_LENGTH = 60;`
  - `export function generateApiToken(): { rawToken: string; tokenPrefix: string };`
  - `export async function hashApiToken(rawToken: string): Promise<string>;`
  - `export function parseTokenScopes(raw: string): ApiTokenScope[];`
  - `export function normalizeRequestedScopes(input: unknown): ApiTokenScope[] | null;`
  - `export function hasRequiredScope(scopes: readonly ApiTokenScope[], required: ApiTokenScope): boolean;`
  - `export function extractBearerToken(authHeader: string | undefined): { present: false } | { present: true; token: string | null };`
  - `export async function requireAuth(c: Context<{ Bindings: Env }>, requiredScope?: ApiTokenScope): Promise<{ ok: true; auth: AuthenticatedUser } | { ok: false; response: Response }>;`

- [ ] **Step 1:** Create `migrations/0010_api_tokens.sql` and update `schema.sql` with `api_tokens` table and indexes (`idx_api_tokens_user_created`, `idx_api_tokens_hash`).
- [ ] **Step 2:** Add `ApiTokenScope`, `AuthenticatedUser`, `ApiTokenRecord` types to `functions/api/_lib/types.ts`.
- [ ] **Step 3:** Implement `functions/api/_lib/apiToken.ts` using Web Crypto (`crypto.getRandomValues`, `SHA-256`, `crypto.subtle.timingSafeEqual`), `extractBearerToken`, `normalizeRequestedScopes`, `parseTokenScopes`, `hasRequiredScope`, and `requireAuth` (checks `Authorization` header first without cookie fallback on invalid token; falls back to `getSession(c)` only when header is absent; schedules `last_used_at` update via `waitUntil` safely).
- [ ] **Step 4:** Write unit tests in `tests/apiToken.test.ts` covering token format (`ne_` + 64 hex), SHA-256 hashing determinism, `extractBearerToken` edge cases, `normalizeRequestedScopes`, `parseTokenScopes`, and `hasRequiredScope`.
- [ ] **Step 5:** Run `npm run typecheck && npx vitest run --config vitest.unit.config.ts tests/apiToken.test.ts` and verify pass.

---

### Task 2: Token Management Endpoints, Bearer Auth Wiring, and Note Search (`?q=`)

**Files:**
- Modify: `functions/api/[[path]].ts`
- Test: `tests/api/api-tokens.test.ts`

**Interfaces:**
- Consumes: `requireAuth`, `generateApiToken`, `hashApiToken`, `normalizeRequestedScopes`, `parseTokenScopes`, `API_TOKEN_MAX_COUNT`, `API_TOKEN_NAME_MAX_LENGTH` from `functions/api/_lib/apiToken.ts`.
- Produces HTTP API:
  - `GET /api/tokens` (cookie session only) → `200 { data: ApiTokenRecord[] }`
  - `POST /api/tokens` (cookie session only) → `201 { data: ApiTokenRecord & { token: string } }`
  - `DELETE /api/tokens/:id` (cookie session only) → `204`
  - `GET /api/auth/me` → supports Bearer token (`{ userId, username, authType: "api_token", scopes }`) and keeps existing cookie session response unchanged.
  - `GET /api/notes` → supports optional `?q=` search (case-insensitive substring match on `title` or `content`, `ESCAPE '\\'`), plus Bearer (`read`).
  - All `/api/notes*`, `/api/groups*`, `/api/notes/:id/share` endpoints → use `requireAuth(c, "read" | "write")`.

- [ ] **Step 1:** Update `functions/api/[[path]].ts`:
  - Add `/api/tokens` (`GET`, `POST`, `DELETE /api/tokens/:id`) strictly guarded by `getSession(c)` (and explicitly reject if `Authorization` header is present or only accept valid cookie session — wait: if `Authorization` header is present on `/api/tokens`, return `403 FORBIDDEN` with `"API 토큰 관리는 브라우저 세션에서만 가능합니다."` when a Bearer token is used, or `401` if no session).
  - Update `GET /api/auth/me` to handle `Authorization` header via `requireAuth(c, "read")` while preserving exact cookie session behavior when no `Authorization` header is present.
  - Update all `/api/groups*`, `/api/notes*`, `/api/notes/:id/share` routes to use `requireAuth(c, "read")` for GETs and `requireAuth(c, "write")` for mutations.
  - Add optional `?q=` search filter to `GET /api/notes` using `escapeLikeQuery` with `LOWER(title) LIKE LOWER(?) ESCAPE '\\' OR LOWER(content) LIKE LOWER(?) ESCAPE '\\'`.
- [ ] **Step 2:** Write comprehensive Worker integration tests in `tests/api/api-tokens.test.ts` covering:
  - Token CRUD (create returns raw token once, list hides raw token & shows prefix, revoke returns 204 & removes from active list, max 20 limit, validation errors).
  - Full note & group CRUD via `Authorization: Bearer ne_...` (create/read/search `?q=` including `%`/`_` escaping/update/conflict/delete/restore).
  - `GET /api/auth/me` with Bearer token.
  - Review Focus cases: invalid Bearer + valid cookie → 401; read-only token on write → 403 `INSUFFICIENT_SCOPE`; valid token on `/api/tokens`, `/api/auth/change-password`, `/api/admin/users` → rejected; revoked & expired token → 401; cross-user isolation (user A's token cannot access user B's notes or revoke user B's tokens).
- [ ] **Step 3:** Run `npm run typecheck && npm run test:integration` and verify all existing + new integration tests pass.

---

### Task 3: LLM-Optimized API Spec (`/llms.txt`, `/api/docs.md`, `/api/openapi.json`)

**Files:**
- Create: `functions/api/_lib/apiSpec.ts`
- Modify: `functions/api/[[path]].ts`
- Test: `tests/apiSpec.test.ts`
- Test: `tests/api/api-docs.test.ts`

**Interfaces:**
- Produces in `functions/api/_lib/apiSpec.ts`:
  - `export function buildOpenApiSpec(baseUrl: string): Record<string, unknown>;`
  - `export function buildMarkdownApiDocs(baseUrl: string): string;`
  - `export function buildLlmsTxt(baseUrl: string): string;`
- Produces HTTP endpoints (all public, `Access-Control-Allow-Origin: *`, `Cache-Control: public, max-age=300`):
  - `GET /api/openapi.json` → `application/json; charset=utf-8`
  - `GET /api/docs.md` → `text/markdown; charset=utf-8` with `Link: </api/openapi.json>; rel="describedby"`
  - `GET /llms.txt` → `text/plain; charset=utf-8` with `Link: </api/docs.md>; rel="describedby", </api/openapi.json>; rel="alternate"`

- [ ] **Step 1:** Implement `functions/api/_lib/apiSpec.ts` following `coding-agent-docs-optimization` rules:
  - OpenAPI 3.1.0 with dynamic `servers: [{ url: baseUrl }]`, `bearerAuth` security scheme, 19 curated operations with verb-noun `operationId`, closed value spaces (`minLength`, `maxLength`, `enum`, `required`, `format`), split `summary` and `description`.
  - Self-contained Markdown docs (`/api/docs.md`) with working `curl` examples first, consistent `$NOTE_API_TOKEN` / `$BASE_URL` placeholders, optimistic concurrency (`updated_at` / `force`) guide, and exact error code → fix mapping table.
  - Standard `/llms.txt` index linking to `/api/docs.md`, `/api/openapi.json`, and `/api-docs`.
- [ ] **Step 2:** Wire `GET /api/openapi.json`, `GET /api/docs.md`, and `GET /llms.txt` in `functions/api/[[path]].ts` (before `/api/*` 404 fallback and `*` SPA fallback).
- [ ] **Step 3:** Write unit tests in `tests/apiSpec.test.ts` verifying OpenAPI 3.1 structure, unique verb-noun `operationId`s (<= 20 operations), dynamic `baseUrl`, required schemas, Markdown completeness, and `llms.txt` links.
- [ ] **Step 4:** Write Worker integration tests in `tests/api/api-docs.test.ts` verifying unauthenticated `200` responses, exact `Content-Type`, CORS header, `Link` headers, and dynamic origin substitution on `/llms.txt`, `/api/docs.md`, `/api/openapi.json`.
- [ ] **Step 5:** Run `npm run typecheck && npm run test` and verify pass.

---

### Task 4: Frontend API Client & API Token Management Modal (`ApiTokenPanel`)

**Files:**
- Modify: `src/lib/api.ts`
- Create: `src/components/ApiTokenPanel.tsx`
- Create: `src/styles/api-token-panel.css`
- Modify: `src/index.css`
- Modify: `src/components/NotesPageLayout.tsx`
- Modify: `src/pages/NotesPage.tsx`
- Test: `tests/apiTokenPanel.test.tsx`

**Interfaces:**
- Produces in `src/lib/api.ts`:
  - `export type ApiTokenScope = "read" | "write";`
  - `export type ApiTokenSummary = { id: string; name: string; token_prefix: string; scopes: ApiTokenScope[]; last_used_at: string | null; expires_at: string | null; created_at: string; };`
  - `export type CreatedApiToken = ApiTokenSummary & { token: string };`
  - `api.tokens.list()`, `api.tokens.create(payload)`, `api.tokens.revoke(id)`
  - `api.notes.list({ groupId?, trashed?, q? })`
- Produces in `src/components/ApiTokenPanel.tsx`:
  - `export function ApiTokenPanel(props: { isOpen: boolean; onClose: () => void; onOpenApiDocs: () => void }): JSX.Element | null`

- [ ] **Step 1:** Extend `src/lib/api.ts` with `api.tokens` methods/types and optional `q` parameter on `api.notes.list`.
- [ ] **Step 2:** Create `src/components/ApiTokenPanel.tsx` and `src/styles/api-token-panel.css` (import CSS in `src/index.css`):
  - Uses `useModalFocus`, `role="dialog"`, `aria-modal="true"`.
  - Token creation form (name, scope preset: `읽기 + 쓰기` vs `읽기 전용`, expiration: `만료 없음` / `30일` / `90일` / `365일`).
  - One-time raw token banner after creation with Copy Token button and Copy LLM Prompt button (includes `${window.location.origin}/api/docs.md`).
  - Active token list with prefix, scope badges, dates, and Revoke button (with confirmation).
  - Link/button to open `/api-docs`.
- [ ] **Step 3:** Wire `"API"` button in `src/components/NotesPageLayout.tsx` sidebar footer and modal state + `useBackHandler` in `src/pages/NotesPage.tsx`.
- [ ] **Step 4:** Write unit tests in `tests/apiTokenPanel.test.tsx` (rendering, creating token, showing one-time token banner, revoking token, error handling).
- [ ] **Step 5:** Run `npm run typecheck && npm run test:unit` and verify pass.

---

### Task 5: Public API Docs Page (`/api-docs`), Routing, and Final Verification

**Files:**
- Create: `src/pages/ApiDocsPage.tsx`
- Create: `src/styles/api-docs.css`
- Modify: `src/index.css`
- Modify: `src/App.tsx`
- Modify: `src/pages/GuidePage.tsx`
- Test: `tests/apiDocsPage.test.tsx`

**Interfaces:**
- Produces `/api-docs` public route in `src/App.tsx` rendering `ApiDocsPage`.

- [ ] **Step 1:** Create `src/pages/ApiDocsPage.tsx` and `src/styles/api-docs.css` (import CSS in `src/index.css`):
  - Works both logged-in and logged-out (shows link back to `/` or `/login` and `/guide`).
  - Displays LLM/Agent machine-readable URLs (`/llms.txt`, `/api/docs.md`, `/api/openapi.json`) with one-click copy and raw view links.
  - Displays copyable LLM integration prompt template.
  - Displays authentication guide (`Authorization: Bearer ne_...`), quick-start `curl` examples (list/search/create/update), endpoint reference table, and error code table.
- [ ] **Step 2:** Register lazy `/api-docs` route in `src/App.tsx` and add an API/LLM integration card or link in `src/pages/GuidePage.tsx`.
- [ ] **Step 3:** Write unit tests in `tests/apiDocsPage.test.tsx` verifying URLs, copyable sections, auth/unauth navigation links, and endpoint reference rendering.
- [ ] **Step 4:** Run full `npm run verify` (`typecheck` + `test:unit` + `test:integration`) and verify 100% pass.
