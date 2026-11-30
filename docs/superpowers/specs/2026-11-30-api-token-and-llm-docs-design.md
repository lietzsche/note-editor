# API 토큰 인증 및 LLM 친화 API 명세 설계

**날짜:** 2026-11-30  
**상태:** 구현 진행 중 (사용자 요청에 따라 사전 승인 없이 설계 → 계획 → 구현 → 검증 후 최종 확인)

## 1. 목적 및 배경

개발자나 외부 LLM(ChatGPT, Claude, 코딩 에이전트 등)이 브라우저 세션 쿠키 없이 **API 토큰(Bearer Token) 하나만으로** 사용자의 노트를 조회·검색·작성·수정·삭제할 수 있도록 한다. 또한 LLM이 API 명세 URL(`/llms.txt`, `/api/docs.md`, `/api/openapi.json`)을 읽고 첫 시도에서 정확하게 API를 호출할 수 있는 기계 가독성 높은 명세와 웹 문서 페이지(`/api-docs`)를 제공한다.

## 2. 목표 / 비목표

### 목표
- 사용자별 개인 API 토큰(PAT) 발급·목록 조회·즉시 폐기 기능 (`GET/POST /api/tokens`, `DELETE /api/tokens/:id`)
- 토큰 원본은 발급 시 단 1회만 반환하고 DB에는 SHA-256 해시와 식별용 접두사(`ne_xxxxxxx`)만 저장
- 권한 스코프(`read`, `write`) 및 선택적 만료일(`expires_in_days`) 지원
- 기존 노트·그룹·공유·내 정보(`/api/auth/me`) API에서 `Authorization: Bearer <token>` 인증 지원
- 노트 목록 API(`GET /api/notes`)에 검색 쿼리 `?q=` 추가 (LLM의 노트 탐색 효율 향상)
- LLM/에이전트 최적화 공개 명세 엔드포인트 제공:
  - `GET /llms.txt` (에이전트 진입 인덱스)
  - `GET /api/docs.md` (자기완결형 Markdown API 레퍼런스)
  - `GET /api/openapi.json` (OpenAPI 3.1.0 JSON 스펙, 19개 큐레이션 오퍼레이션)
- 웹 UI 제공:
  - 사이드바 "API" 버튼 → API 토큰 관리 모달(`ApiTokenPanel`)
  - 공개 API 문서 페이지(`/api-docs`, `ApiDocsPage`)

### 비목표
- OAuth 2.0 인가 서버 구현
- API 토큰을 이용한 토큰 관리(`/api/tokens`), 비밀번호 변경(`/api/auth/change-password`), 관리자 API(`/api/admin/*`), 세션 전환(`/api/auth/switch`) 허용 (쿠키 세션 전용 유지)
- MCP 서버 별도 호스팅 (추후 OpenAPI 스펙 기반으로 쉽게 확장 가능)

## 3. 접근 방식 비교

1. **별도 `/api/v1/*` 전용 라우트 신설**
   - 장점: 내부 UI API와 외부 API 분리.
   - 단점: CRUD·충돌 처리·권한 검증 로직이 이중화되어 유지보수 비용과 스펙 드리프트 위험이 큼.
2. **기존 `/api/*` 라우트에 통합 인증 헬퍼(`requireAuth`) 적용 + 공개 명세 엔드포인트 추가 (채택)**
   - 장점: 단일 진실 원천(Single Source of Truth), 기존 낙관적 동시성 제어(`updated_at`/`force`)와 검증 로직을 100% 재사용, 최소 코드 변경으로 높은 안정성.
   - 단점: 쿠키 전용 엔드포인트와 토큰 허용 엔드포인트 경계를 명확히 유지해야 함 → 통합 테스트로 경계를 강제 검증.

## 4. 상세 설계

### 4.1 데이터베이스 스키마 (`migrations/0010_api_tokens.sql`, `schema.sql`)
- `api_tokens` 테이블:
  - `id TEXT PRIMARY KEY` (UUID)
  - `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`
  - `name TEXT NOT NULL` (1..60자)
  - `token_prefix TEXT NOT NULL` (앞 10자, 예: `ne_a1b2c3d`)
  - `token_hash TEXT NOT NULL UNIQUE` (SHA-256 hex)
  - `scopes TEXT NOT NULL DEFAULT 'read,write'` (`"read"` 또는 `"read,write"`)
  - `last_used_at TEXT`
  - `expires_at TEXT`
  - `revoked_at TEXT`
  - `created_at TEXT NOT NULL DEFAULT (datetime('now'))`
- 인덱스: `idx_api_tokens_user_created(user_id, created_at)`, `idx_api_tokens_hash(token_hash)`.

### 4.2 토큰 형식 및 보안 (`functions/api/_lib/apiToken.ts`)
- 형식: `ne_` + 64자리 소문자 hex (`crypto.getRandomValues(new Uint8Array(32))`, 총 67자).
- 검증:
  - `Authorization` 헤더가 존재하면 반드시 Bearer 토큰으로만 인증하며 쿠키 세션으로 폴백하지 않는다.
  - SHA-256 해시로 DB 조회 후 `crypto.subtle.timingSafeEqual`로 상수 시간 비교.
  - `revoked_at !== null` 또는 `expires_at <= now`이면 `401 UNAUTHORIZED`.
  - 스코프 부족 시 `403 INSUFFICIENT_SCOPE`.
  - 유효 토큰 사용 시 `c.executionCtx.waitUntil`로 `last_used_at` 비동기 갱신.
- 사용자당 활성 토큰 최대 20개 (`422 LIMIT`).
- 토큰 발급/폐기 시 `audit_logs`에 `api_token_created`, `api_token_revoked` 기록.

### 4.3 엔드포인트 권한 매트릭스
- **공개 (인증 불필요)**: `GET /llms.txt`, `GET /api/docs.md`, `GET /api/openapi.json`, `GET /api/shared/:shareToken`
- **쿠키 세션 전용 (토큰 차단 → 401/403)**: `GET/POST /api/tokens`, `DELETE /api/tokens/:id`, `POST /api/auth/logout`, `POST /api/auth/switch`, `PUT /api/auth/startup-note`, `POST /api/auth/change-password`, `/api/admin/*`
- **Bearer(`read`) 또는 쿠키**: `GET /api/auth/me`, `GET /api/notes` (`?group_id=`, `?trashed=only`, `?q=`), `GET /api/notes/:id`, `GET /api/groups`, `GET /api/notes/:id/share`
- **Bearer(`write`) 또는 쿠키**: `POST /api/notes`, `PATCH/PUT /api/notes/:id`, `PATCH /api/notes/:id/group`, `POST /api/notes/reorder`, `DELETE /api/notes/:id`, `POST /api/notes/:id/restore`, `DELETE /api/notes/:id/permanent`, `POST/PUT/DELETE /api/groups*`, `POST /api/groups/reorder`, `POST/DELETE /api/notes/:id/share`

### 4.4 LLM 최적화 명세 (`functions/api/_lib/apiSpec.ts`)
- `coding-agent-docs-optimization` 원칙 반영:
  - OpenAPI 3.1.0: 동적 `servers[0].url` (요청 origin), 명확한 verb-noun `operationId` (19개), 제약된 값 공간(`minLength`, `maxLength`, `enum`, `required`, `format`), `summary`/`description` 분리.
  - Markdown (`/api/docs.md`): 단독 실행 가능한 `curl` 예시 우선, 통일된 플레이스홀더(`$NOTE_API_TOKEN`, `$BASE_URL`), 정확한 에러 코드-해결책 매핑 표, 낙관적 동시성(`updated_at`/`force`) 가이드.
  - `/llms.txt`: 표준 인덱스 포맷으로 `/api/docs.md`, `/api/openapi.json`, `/api-docs` 링크 제공.
  - 세 공개 명세 엔드포인트 모두 `Access-Control-Allow-Origin: *` 및 `Cache-Control: public, max-age=300` 설정.

### 4.5 UI 설계
- `ApiTokenPanel` (`src/components/ApiTokenPanel.tsx`): 사이드바 하단 `API` 버튼으로 열리는 모달. 토큰 생성(이름, 권한, 만료일), 1회성 토큰 복사 + LLM 연동 프롬프트 복사, 활성 토큰 목록 및 폐기, `/api-docs` 링크 제공.
- `ApiDocsPage` (`/api-docs`, `src/pages/ApiDocsPage.tsx`): 비로그인 상태에서도 열람 가능한 개발자·LLM API 명세 페이지. `/llms.txt`, `/api/docs.md`, `/api/openapi.json` URL 원클릭 복사, LLM 프롬프트 스니펫, 빠른 시작 `curl`, 엔드포인트 요약 및 에러 코드 표 제공.
