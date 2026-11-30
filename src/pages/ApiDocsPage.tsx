import { useEffect, useState, type ReactNode } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import ThemeToggle from "../components/ThemeToggle";
import { buildLlmIntegrationPrompt } from "../components/ApiTokenPanel";

function SpaLink({
  to,
  className,
  children,
}: {
  to: string;
  className?: string;
  children: ReactNode;
}) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Link to={to} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} className={className}>
      {children}
    </a>
  );
}

type Props = {
  isAuthenticated?: boolean;
  username?: string | null;
  baseUrl?: string;
};

type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
type EndpointScope = "read" | "write" | "공개";

type EndpointItem = {
  method: HttpMethod;
  path: string;
  scope: EndpointScope;
  category: "인증" | "노트" | "그룹" | "공유";
  description: string;
};

type ErrorCodeItem = {
  status: number;
  code: string;
  cause: string;
  resolution: string;
};

type CopyState = {
  key: string;
  status: "copied" | "error";
} | null;

const ENDPOINTS: EndpointItem[] = [
  {
    method: "GET",
    path: "/api/auth/me",
    scope: "read",
    category: "인증",
    description: "현재 Bearer API 토큰 검증 및 사용자 ID·권한(scopes) 조회",
  },
  {
    method: "GET",
    path: "/api/notes",
    scope: "read",
    category: "노트",
    description: "활성/휴지통 노트 목록 조회 및 키워드(?q=), 그룹(?group_id=), 휴지통(?trashed=only) 필터링",
  },
  {
    method: "POST",
    path: "/api/notes",
    scope: "write",
    category: "노트",
    description: "새 마크다운 노트 작성 (group_id 미지정 시 기본 '미분류' 그룹에 저장)",
  },
  {
    method: "GET",
    path: "/api/notes/:id",
    scope: "read",
    category: "노트",
    description: "단일 노트 전체 본문 및 낙관적 동시성용 최신 updated_at 조회",
  },
  {
    method: "PATCH",
    path: "/api/notes/:id",
    scope: "write",
    category: "노트",
    description: "노트 제목·본문·그룹 부분 수정 (updated_at 충돌 감지 및 force 덮어쓰기 지원)",
  },
  {
    method: "PATCH",
    path: "/api/notes/:id/group",
    scope: "write",
    category: "노트",
    description: "노트를 다른 그룹으로 이동 (group_id: null 지정 시 '미분류'로 이동)",
  },
  {
    method: "POST",
    path: "/api/notes/reorder",
    scope: "write",
    category: "노트",
    description: "전체 활성 노트 또는 특정 그룹 내 노트의 표시 순서 변경",
  },
  {
    method: "DELETE",
    path: "/api/notes/:id",
    scope: "write",
    category: "노트",
    description: "노트를 휴지통으로 소프트 삭제 (기존 공개 공유 링크 자동 비활성화)",
  },
  {
    method: "POST",
    path: "/api/notes/:id/restore",
    scope: "write",
    category: "노트",
    description: "휴지통에 보관된 노트를 활성 상태로 복원",
  },
  {
    method: "DELETE",
    path: "/api/notes/:id/permanent",
    scope: "write",
    category: "노트",
    description: "휴지통에 있는 노트를 영구 삭제 (복구 불가)",
  },
  {
    method: "GET",
    path: "/api/groups",
    scope: "read",
    category: "그룹",
    description: "사용자의 노트 그룹 목록 조회 (position 오름차순)",
  },
  {
    method: "POST",
    path: "/api/groups",
    scope: "write",
    category: "그룹",
    description: "새 그룹 생성 (이름 1~40자, 사용자당 최대 30개)",
  },
  {
    method: "PUT",
    path: "/api/groups/:id",
    scope: "write",
    category: "그룹",
    description: "그룹 이름 변경 (기본 '미분류' 그룹 제외)",
  },
  {
    method: "DELETE",
    path: "/api/groups/:id",
    scope: "write",
    category: "그룹",
    description: "그룹 삭제 (소속 노트는 '미분류' 그룹으로 안전 자동 이동)",
  },
  {
    method: "POST",
    path: "/api/groups/reorder",
    scope: "write",
    category: "그룹",
    description: "그룹 표시 순서 일괄 변경",
  },
  {
    method: "GET",
    path: "/api/notes/:id/share",
    scope: "read",
    category: "공유",
    description: "노트의 공개 공유 링크 상태, 만료 시각, 누적 조회수 조회",
  },
  {
    method: "POST",
    path: "/api/notes/:id/share",
    scope: "write",
    category: "공유",
    description: "활성 노트의 공개 공유 링크 활성화 또는 만료 시각(expires_at) 갱신",
  },
  {
    method: "DELETE",
    path: "/api/notes/:id/share",
    scope: "write",
    category: "공유",
    description: "노트의 공개 공유 링크 즉시 비활성화",
  },
  {
    method: "GET",
    path: "/api/shared/:shareToken",
    scope: "공개",
    category: "공유",
    description: "인증 없이 공개 공유된 노트를 읽기 전용으로 조회",
  },
];

const ERROR_CODES: ErrorCodeItem[] = [
  {
    status: 401,
    code: "UNAUTHORIZED",
    cause: "Authorization 헤더 누락, 형식 오류, 폐기되었거나 만료된 Bearer 토큰",
    resolution: "GET /api/auth/me로 토큰을 검증하거나 Note Editor UI에서 새 API 토큰을 발급하세요.",
  },
  {
    status: 403,
    code: "INSUFFICIENT_SCOPE",
    cause: "읽기 전용([\"read\"]) 토큰으로 쓰기(POST/PATCH/PUT/DELETE) 엔드포인트 호출",
    resolution: "UI의 API 토큰 관리에서 '읽기 + 쓰기' 권한 토큰을 발급해 사용하세요.",
  },
  {
    status: 400,
    code: "VALIDATION",
    cause: "필수 필드 누락, 길이 제한 초과(제목 1~120자, 본문 20,000자, 그룹 1~40자), 잘못된 쿼리 조합",
    resolution: "요청 필드 타입·길이 제한과 쿼리 파라미터(group_id와 trashed=only 동시 사용 불가)를 수정 후 재시도하세요.",
  },
  {
    status: 400,
    code: "BAD_JSON",
    cause: "요청 본문이 올바른 JSON 형식이 아님",
    resolution: "Content-Type: application/json 헤더와 유효한 JSON 객체 본문(선택 입력 시 {})을 전송하세요.",
  },
  {
    status: 409,
    code: "CONFLICT",
    cause: "updated_at 낙관적 동시성 충돌, 중복 그룹명, 휴지통 상태 전이 오류",
    resolution: "409 응답의 data에서 최신 노트를 병합한 뒤 새 updated_at으로 재시도하거나(또는 force: true), 휴지통 상태를 확인하세요.",
  },
  {
    status: 404,
    code: "NOT_FOUND",
    cause: "존재하지 않거나 다른 사용자 소유의 노트·그룹·공유 토큰·경로",
    resolution: "GET /api/notes 또는 GET /api/groups로 유효한 ID를 다시 조회하세요.",
  },
  {
    status: 403,
    code: "FORBIDDEN",
    cause: "기본 '미분류' 그룹 수정/삭제, 타인 그룹 접근, 또는 브라우저 세션 전용 API(/api/tokens 등) 호출",
    resolution: "GET /api/groups에서 허용된 그룹 ID를 사용하고, 토큰 관리·비밀번호 변경은 웹 UI에서만 수행하세요.",
  },
  {
    status: 422,
    code: "LIMIT",
    cause: "사용자당 최대 그룹 개수(30개) 초과",
    resolution: "기존 그룹을 재사용하거나 사용하지 않는 그룹을 삭제한 뒤 다시 생성하세요.",
  },
];

function resolveOrigin(baseUrl?: string): string {
  const raw =
    baseUrl ??
    (typeof window !== "undefined" ? window.location.origin : "https://note.lietzsche.org");
  return raw.trim().replace(/\/+$/, "");
}

export function ApiDocsPage({
  isAuthenticated = false,
  username = null,
  baseUrl,
}: Props) {
  const [copyState, setCopyState] = useState<CopyState>(null);

  useEffect(() => {
    if (!copyState) return undefined;
    const timer = setTimeout(() => setCopyState(null), 2000);
    return () => clearTimeout(timer);
  }, [copyState]);

  const origin = resolveOrigin(baseUrl);
  const llmPrompt = buildLlmIntegrationPrompt(origin);

  const entryPoints = [
    {
      key: "llms-txt",
      badge: "text/plain",
      title: "LLM 인덱스",
      recommended: false,
      url: `${origin}/llms.txt`,
      description: "에이전트가 문서 위치, 인증 방식, 핵심 기능을 빠르게 파악하는 표준 진입점",
    },
    {
      key: "docs-md",
      badge: "text/markdown",
      title: "LLM/개발자용 전체 Markdown 명세",
      recommended: true,
      url: `${origin}/api/docs.md`,
      description: "실행 가능한 curl 예제, 동시성 가이드, 전체 엔드포인트와 에러 복구 표가 포함된 단일 문서",
    },
    {
      key: "openapi-json",
      badge: "application/json",
      title: "OpenAPI 3.1.0 JSON 스펙",
      recommended: false,
      url: `${origin}/api/openapi.json`,
      description: "Tool calling, SDK 자동 생성, 스키마 검증에 바로 사용할 수 있는 19개 오퍼레이션 명세",
    },
  ];

  const curlExamples = [
    {
      key: "curl-me",
      title: "1. 토큰 확인 (GET /api/auth/me)",
      scope: "read" as const,
      code: `curl -sS "${origin}/api/auth/me" \\\n  -H "Authorization: Bearer $NOTE_API_TOKEN"`,
    },
    {
      key: "curl-search",
      title: "2. 노트 검색 및 목록 조회 (GET /api/notes?q=...)",
      scope: "read" as const,
      code: `curl -sS "${origin}/api/notes?q=회의" \\\n  -H "Authorization: Bearer $NOTE_API_TOKEN"`,
    },
    {
      key: "curl-create",
      title: "3. 새 노트 작성 (POST /api/notes)",
      scope: "write" as const,
      code: `curl -sS -X POST "${origin}/api/notes" \\\n  -H "Authorization: Bearer $NOTE_API_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "title": "주간 회의 메모",\n    "content": "## 안건\\n- API 토큰 연동 확인"\n  }'`,
    },
    {
      key: "curl-update",
      title: "4. 노트 안전 수정 — updated_at 충돌 감지 (PATCH /api/notes/:id)",
      scope: "write" as const,
      code: `curl -sS -X PATCH "${origin}/api/notes/<NOTE_ID>" \\\n  -H "Authorization: Bearer $NOTE_API_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "content": "## 안건\\n- API 토큰 연동 완료",\n    "updated_at": "2026-11-30T09:00:00.000Z"\n  }'`,
    },
  ];

  async function copyText(key: string, text: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      setCopyState({ key, status: "error" });
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopyState({ key, status: "copied" });
    } catch {
      setCopyState({ key, status: "error" });
    }
  }

  function getCopyLabel(key: string, idleLabel: string): string {
    if (copyState?.key !== key) return idleLabel;
    return copyState.status === "copied" ? "복사됨" : "복사 실패";
  }

  const destinationPath = isAuthenticated ? "/" : "/login";
  const destinationLabel = isAuthenticated ? "노트로 돌아가기" : "로그인";

  return (
    <main className="api-docs-shell">
      <div className="api-docs-container">
        <nav className="api-docs-topbar" aria-label="API 명세 상단 내비게이션">
          <div className="api-docs-topbar__brand">
            <span className="api-docs-eyebrow">Developer &amp; LLM API</span>
            {isAuthenticated && username && (
              <span className="api-docs-user-pill">@{username}</span>
            )}
          </div>
          <div className="api-docs-topbar__actions">
            <ThemeToggle compact />
            <SpaLink to="/guide" className="api-docs-nav-link">
              사용 가이드
            </SpaLink>
            <SpaLink to={destinationPath} className="api-docs-nav-link api-docs-nav-link--primary">
              {destinationLabel}
            </SpaLink>
          </div>
        </nav>

        <header className="api-docs-hero">
          <span className="api-docs-hero__kicker">PUBLIC REST &amp; AGENT SPEC</span>
          <h1 className="api-docs-hero__title">Note Editor API 명세</h1>
          <p className="api-docs-hero__subtitle">
            개인 API 토큰(<code>Authorization: Bearer</code>)과 공개 기계 가독 명세만으로 개발자 도구와
            LLM 에이전트가 노트를 안전하게 조회·검색·작성·수정·공유할 수 있습니다.
          </p>
        </header>

        <section className="api-docs-section" aria-labelledby="api-docs-entrypoints-heading">
          <div className="api-docs-section__head">
            <span className="api-docs-badge">LLM / Agent Entry Points</span>
            <h2 id="api-docs-entrypoints-heading" className="api-docs-section__title">
              LLM · 에이전트 진입점 URL
            </h2>
            <p className="api-docs-section__desc">
              아래 공개 URL은 인증 없이 누구나 읽을 수 있으며, Claude·ChatGPT·코딩 에이전트에 그대로 전달할 수 있습니다.
            </p>
          </div>

          <div className="api-docs-entry-grid">
            {entryPoints.map((entry) => (
              <article
                key={entry.key}
                className={`api-docs-entry-card${entry.recommended ? " is-recommended" : ""}`}
              >
                <div className="api-docs-entry-card__top">
                  <div className="api-docs-entry-card__badges">
                    <span className="api-docs-format-pill">{entry.badge}</span>
                    {entry.recommended && (
                      <span className="api-docs-recommend-pill">추천</span>
                    )}
                  </div>
                  <h3 className="api-docs-entry-card__title">{entry.title}</h3>
                  <p className="api-docs-entry-card__desc">{entry.description}</p>
                </div>

                <div className="api-docs-url-box">
                  <code className="api-docs-url-code">{entry.url}</code>
                </div>

                <div className="api-docs-entry-card__actions">
                  <button
                    type="button"
                    className="api-docs-btn api-docs-btn--primary"
                    onClick={() => {
                      void copyText(entry.key, entry.url);
                    }}
                  >
                    {getCopyLabel(entry.key, "URL 복사")}
                  </button>
                  <a
                    href={entry.url}
                    target="_blank"
                    rel="noreferrer"
                    className="api-docs-btn api-docs-btn--secondary"
                  >
                    원본 열기
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="api-docs-section" aria-labelledby="api-docs-prompt-heading">
          <div className="api-docs-section__head api-docs-section__head--row">
            <div>
              <span className="api-docs-badge">Ready-to-Use Prompt</span>
              <h2 id="api-docs-prompt-heading" className="api-docs-section__title">
                LLM에 바로 붙여넣을 연동 프롬프트
              </h2>
              <p className="api-docs-section__desc">
                발급받은 토큰만 채워 AI 채팅이나 에이전트에 붙여넣으면 API 문서를 읽고 안전하게 호출합니다.
              </p>
            </div>
            <button
              type="button"
              className="api-docs-btn api-docs-btn--primary"
              onClick={() => {
                void copyText("llm-prompt", llmPrompt);
              }}
            >
              {getCopyLabel("llm-prompt", "프롬프트 복사")}
            </button>
          </div>

          <pre className="api-docs-pre api-docs-pre--prompt">
            <code>{llmPrompt}</code>
          </pre>
        </section>

        <section className="api-docs-section" aria-labelledby="api-docs-auth-heading">
          <div className="api-docs-section__head">
            <span className="api-docs-badge">Authentication &amp; Quick Start</span>
            <h2 id="api-docs-auth-heading" className="api-docs-section__title">
              인증 및 빠른 시작 (curl)
            </h2>
            <p className="api-docs-section__desc">
              웹 UI 사이드바의 <strong>API</strong> 메뉴에서 개인 토큰(<code>ne_...</code>)을 발급한 뒤
              모든 인증 요청에 <code>Authorization: Bearer $NOTE_API_TOKEN</code> 헤더를 포함하세요.
            </p>
          </div>

          <div className="api-docs-auth-summary">
            <div className="api-docs-auth-pill-card">
              <span className="api-docs-auth-label">인증 헤더</span>
              <code className="api-docs-inline-code">Authorization: Bearer $NOTE_API_TOKEN</code>
            </div>
            <div className="api-docs-auth-pill-card">
              <span className="api-docs-auth-label">권한 스코프</span>
              <div className="api-docs-scope-row">
                <span className="api-docs-scope-badge is-read">read</span>
                <span className="api-docs-scope-text">모든 GET 조회·검색 엔드포인트</span>
              </div>
              <div className="api-docs-scope-row">
                <span className="api-docs-scope-badge is-write">write</span>
                <span className="api-docs-scope-text">작성·수정·정렬·삭제·복원·공유 (read 자동 포함)</span>
              </div>
            </div>
          </div>

          <p className="api-docs-callout">
            보안을 위해 토큰 발급·폐기(<code>/api/tokens</code>), 비밀번호 변경, 계정 전환 및 관리자 API는
            브라우저 쿠키 세션 전용이며 API 토큰으로는 호출할 수 없습니다.
          </p>

          <div className="api-docs-curl-grid">
            {curlExamples.map((example) => (
              <article key={example.key} className="api-docs-code-card">
                <div className="api-docs-code-card__head">
                  <div className="api-docs-code-card__titleWrap">
                    <span className={`api-docs-scope-badge is-${example.scope}`}>
                      {example.scope}
                    </span>
                    <h3 className="api-docs-code-card__title">{example.title}</h3>
                  </div>
                  <button
                    type="button"
                    className="api-docs-copy-mini"
                    onClick={() => {
                      void copyText(example.key, example.code);
                    }}
                  >
                    {getCopyLabel(example.key, "복사")}
                  </button>
                </div>
                <pre className="api-docs-pre">
                  <code>{example.code}</code>
                </pre>
              </article>
            ))}
          </div>
        </section>

        <section className="api-docs-section" aria-labelledby="api-docs-endpoints-heading">
          <div className="api-docs-section__head">
            <span className="api-docs-badge">Endpoint Reference · 19 Operations</span>
            <h2 id="api-docs-endpoints-heading" className="api-docs-section__title">
              엔드포인트 요약 표
            </h2>
            <p className="api-docs-section__desc">
              요청/응답 JSON 스키마와 상세 제약 조건은 <code>/api/docs.md</code> 또는 <code>/api/openapi.json</code>에서 확인할 수 있습니다.
            </p>
          </div>

          <div className="api-docs-table-wrap">
            <table className="api-docs-table">
              <thead>
                <tr>
                  <th scope="col">메서드</th>
                  <th scope="col">경로</th>
                  <th scope="col">권한</th>
                  <th scope="col">설명</th>
                </tr>
              </thead>
              <tbody>
                {ENDPOINTS.map((endpoint) => (
                  <tr key={`${endpoint.method}-${endpoint.path}`}>
                    <td>
                      <span
                        className={`api-docs-method api-docs-method--${endpoint.method.toLowerCase()}`}
                      >
                        {endpoint.method}
                      </span>
                    </td>
                    <td>
                      <code className="api-docs-path">{endpoint.path}</code>
                    </td>
                    <td>
                      <span
                        className={`api-docs-scope-badge is-${
                          endpoint.scope === "공개" ? "public" : endpoint.scope
                        }`}
                      >
                        {endpoint.scope}
                      </span>
                    </td>
                    <td className="api-docs-table__desc">{endpoint.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="api-docs-section" aria-labelledby="api-docs-errors-heading">
          <div className="api-docs-section__head">
            <span className="api-docs-badge">Error Recovery</span>
            <h2 id="api-docs-errors-heading" className="api-docs-section__title">
              에러 코드 및 해결 방법
            </h2>
            <p className="api-docs-section__desc">
              모든 에러 응답은 <code>{`{ "error": { "code": "...", "message": "..." } }`}</code> 형식을 따릅니다.
            </p>
          </div>

          <div className="api-docs-table-wrap">
            <table className="api-docs-table">
              <thead>
                <tr>
                  <th scope="col">HTTP</th>
                  <th scope="col">에러 코드</th>
                  <th scope="col">원인</th>
                  <th scope="col">해결 방법</th>
                </tr>
              </thead>
              <tbody>
                {ERROR_CODES.map((item) => (
                  <tr key={`${item.status}-${item.code}`}>
                    <td>
                      <span className="api-docs-status-code">{item.status}</span>
                    </td>
                    <td>
                      <code className="api-docs-error-code">{item.code}</code>
                    </td>
                    <td className="api-docs-table__desc">{item.cause}</td>
                    <td className="api-docs-table__desc">{item.resolution}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}

export default ApiDocsPage;
