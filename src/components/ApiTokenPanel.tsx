import { useCallback, useEffect, useId, useState } from "react";
import {
  api,
  type ApiTokenScope,
  type ApiTokenSummary,
  type CreatedApiToken,
} from "../lib/api";
import { useModalFocus } from "../lib/useModalFocus";

type ScopePreset = "read_write" | "read_only";
type ExpirationPreset = "never" | "30" | "90" | "365";
type CopyFeedback = "idle" | "copied" | "error";

type Props = {
  isOpen: boolean;
  onClose: () => void;
  onOpenApiDocs: () => void;
  initialTokens?: ApiTokenSummary[];
  initialCreatedToken?: CreatedApiToken | null;
};

export function buildEnvSnippet(origin: string, token: string): string {
  const baseUrl = origin.replace(/\/+$/, "");
  return [
    `NOTE_API_BASE_URL=${baseUrl}`,
    `NOTE_API_TOKEN=${token.trim()}`,
  ].join("\n");
}

export function buildLlmIntegrationPrompt(origin: string): string {
  const baseUrl = origin.replace(/\/+$/, "");
  return [
    `다음 Note Editor API 문서를 먼저 읽고 내 노트를 조회·검색·작성·수정해줘.`,
    `- API 문서 (Markdown): ${baseUrl}/api/docs.md`,
    `- OpenAPI 스펙 (JSON): ${baseUrl}/api/openapi.json`,
    `- 인증 헤더: Authorization: Bearer $NOTE_API_TOKEN (.env 또는 로컬 환경변수 사용)`,
    ``,
    `요청 전에 문서의 엔드포인트, 스코프, 낙관적 동시성(updated_at) 규칙을 확인하고 안전하게 호출해줘.`,
    `보안을 위해 NOTE_API_TOKEN 원문 값은 채팅 응답이나 로그에 절대 출력하지 마.`,
  ].join("\n");
}

function formatKoreanDateTime(value: string | null, fallback: string): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function resolveScopes(preset: ScopePreset): ApiTokenScope[] {
  return preset === "read_only" ? ["read"] : ["read", "write"];
}

function resolveExpiresInDays(preset: ExpirationPreset): number | null {
  if (preset === "never") return null;
  return Number(preset);
}

export function ApiTokenPanel({
  isOpen,
  onClose,
  onOpenApiDocs,
  initialTokens,
  initialCreatedToken = null,
}: Props) {
  const [tokens, setTokens] = useState<ApiTokenSummary[]>(initialTokens ?? []);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [scopePreset, setScopePreset] = useState<ScopePreset>("read_write");
  const [expirationPreset, setExpirationPreset] = useState<ExpirationPreset>("never");
  const [creating, setCreating] = useState(false);

  const [createdToken, setCreatedToken] = useState<CreatedApiToken | null>(initialCreatedToken);
  const [tokenCopyFeedback, setTokenCopyFeedback] = useState<CopyFeedback>("idle");
  const [envCopyFeedback, setEnvCopyFeedback] = useState<CopyFeedback>("idle");
  const [promptCopyFeedback, setPromptCopyFeedback] = useState<CopyFeedback>("idle");

  const [confirmingRevokeId, setConfirmingRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const nameInputId = useId();
  const scopeSelectId = useId();
  const expirationSelectId = useId();

  const dialogRef = useModalFocus<HTMLElement>({
    active: isOpen,
    onEscape: onClose,
  });

  const fetchTokens = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await api.tokens.list();
      setTokens(list);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "API 토큰 목록을 불러오지 못했습니다."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setCreatedToken(null);
      setActionError(null);
      setConfirmingRevokeId(null);
      setTokenCopyFeedback("idle");
      setEnvCopyFeedback("idle");
      setPromptCopyFeedback("idle");
      setName("");
      setScopePreset("read_write");
      setExpirationPreset("never");
      return;
    }

    if (initialTokens === undefined) {
      void fetchTokens();
    }
  }, [isOpen, fetchTokens, initialTokens]);

  useEffect(() => {
    if (tokenCopyFeedback === "idle") return undefined;
    const timer = setTimeout(() => setTokenCopyFeedback("idle"), 2000);
    return () => clearTimeout(timer);
  }, [tokenCopyFeedback]);

  useEffect(() => {
    if (envCopyFeedback === "idle") return undefined;
    const timer = setTimeout(() => setEnvCopyFeedback("idle"), 2000);
    return () => clearTimeout(timer);
  }, [envCopyFeedback]);

  useEffect(() => {
    if (promptCopyFeedback === "idle") return undefined;
    const timer = setTimeout(() => setPromptCopyFeedback("idle"), 2000);
    return () => clearTimeout(timer);
  }, [promptCopyFeedback]);

  if (!isOpen) return null;

  async function handleCreateToken(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setActionError("토큰 이름을 입력하세요.");
      return;
    }

    setCreating(true);
    setActionError(null);
    try {
      const created = await api.tokens.create({
        name: trimmedName,
        scopes: resolveScopes(scopePreset),
        expires_in_days: resolveExpiresInDays(expirationPreset),
      });
      setCreatedToken(created);
      setTokenCopyFeedback("idle");
      setEnvCopyFeedback("idle");
      setPromptCopyFeedback("idle");
      setName("");
      setScopePreset("read_write");
      setExpirationPreset("never");
      setTokens((prev) => [
        {
          id: created.id,
          name: created.name,
          token_prefix: created.token_prefix,
          scopes: created.scopes,
          last_used_at: created.last_used_at,
          expires_at: created.expires_at,
          created_at: created.created_at,
        },
        ...prev,
      ]);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "API 토큰을 발급하지 못했습니다."
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleCopyToken() {
    if (!createdToken || typeof navigator === "undefined" || !navigator.clipboard) {
      setTokenCopyFeedback("error");
      return;
    }
    try {
      await navigator.clipboard.writeText(createdToken.token);
      setTokenCopyFeedback("copied");
    } catch {
      setTokenCopyFeedback("error");
    }
  }

  async function handleCopyEnvSnippet() {
    if (!createdToken || typeof navigator === "undefined" || !navigator.clipboard) {
      setEnvCopyFeedback("error");
      return;
    }
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    try {
      await navigator.clipboard.writeText(buildEnvSnippet(origin, createdToken.token));
      setEnvCopyFeedback("copied");
    } catch {
      setEnvCopyFeedback("error");
    }
  }

  async function handleCopyLlmPrompt() {
    if (typeof navigator === "undefined" || !navigator.clipboard) {
      setPromptCopyFeedback("error");
      return;
    }
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    try {
      await navigator.clipboard.writeText(buildLlmIntegrationPrompt(origin));
      setPromptCopyFeedback("copied");
    } catch {
      setPromptCopyFeedback("error");
    }
  }

  async function handleRevokeToken(tokenId: string) {
    setRevokingId(tokenId);
    setActionError(null);
    try {
      await api.tokens.revoke(tokenId);
      setTokens((prev) => prev.filter((item) => item.id !== tokenId));
      setConfirmingRevokeId(null);
      if (createdToken?.id === tokenId) {
        setCreatedToken(null);
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "API 토큰을 폐기하지 못했습니다."
      );
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div className="api-token-panel__backdrop" onClick={onClose}>
      <section
        ref={dialogRef}
        className="api-token-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="api-token-panel-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="api-token-panel__header">
          <div className="api-token-panel__headerCopy">
            <span className="api-token-panel__eyebrow">Developer &amp; LLM API</span>
            <h2 id="api-token-panel-title" className="api-token-panel__title">
              API 토큰 관리
            </h2>
            <p className="api-token-panel__subtitle">
              개발자 도구와 LLM 에이전트가 Authorization: Bearer 토큰으로 노트를 조회·검색·작성할 수 있도록 개인 API 토큰을 발급하고 관리합니다.
            </p>
          </div>

          <div className="api-token-panel__headerActions">
            <button
              type="button"
              className="api-token-panel__docsBtn"
              onClick={onOpenApiDocs}
            >
              API 명세 보기
            </button>
            <button
              type="button"
              className="api-token-panel__close"
              onClick={onClose}
              aria-label="API 토큰 관리 패널 닫기"
            >
              닫기
            </button>
          </div>
        </header>

        <div className="api-token-panel__body">
          {createdToken && (
            <section
              className="api-token-panel__reveal"
              aria-label="새로 발급된 API 토큰"
              role="status"
            >
              <div className="api-token-panel__revealHeader">
                <div>
                  <strong>새 API 토큰이 발급되었습니다: {createdToken.name}</strong>
                  <p className="api-token-panel__revealWarning">
                    이 토큰은 지금 한 번만 표시됩니다. 채팅창에 직접 붙여넣지 말고 로컬 .env에 저장한 뒤 환경변수($NOTE_API_TOKEN)로 참조하세요.
                  </p>
                </div>
                <button
                  type="button"
                  className="api-token-panel__dismissBtn"
                  onClick={() => setCreatedToken(null)}
                >
                  확인 완료
                </button>
              </div>

              <div className="api-token-panel__tokenBox">
                <code className="api-token-panel__tokenValue">{createdToken.token}</code>
              </div>

              <div className="api-token-panel__revealActions">
                <button
                  type="button"
                  className="api-token-panel__action api-token-panel__action--primary"
                  onClick={() => {
                    void handleCopyToken();
                  }}
                >
                  {tokenCopyFeedback === "copied"
                    ? "토큰 복사됨"
                    : tokenCopyFeedback === "error"
                      ? "복사 실패"
                      : "토큰 복사"}
                </button>
                <button
                  type="button"
                  className="api-token-panel__action api-token-panel__action--secondary"
                  onClick={() => {
                    void handleCopyEnvSnippet();
                  }}
                >
                  {envCopyFeedback === "copied"
                    ? ".env 복사됨"
                    : envCopyFeedback === "error"
                      ? "복사 실패"
                      : ".env 복사"}
                </button>
                <button
                  type="button"
                  className="api-token-panel__action api-token-panel__action--secondary"
                  onClick={() => {
                    void handleCopyLlmPrompt();
                  }}
                >
                  {promptCopyFeedback === "copied"
                    ? "LLM 프롬프트 복사됨"
                    : promptCopyFeedback === "error"
                      ? "복사 실패"
                      : "LLM 프롬프트 복사"}
                </button>
              </div>
            </section>
          )}

          <form className="api-token-panel__form" onSubmit={(event) => {
            void handleCreateToken(event);
          }}>
            <div className="api-token-panel__sectionHeading">
              <h3>새 토큰 발급</h3>
              <span>Bearer 인증 전용</span>
            </div>

            <label className="api-token-panel__field" htmlFor={nameInputId}>
              <span>토큰 이름</span>
              <input
                id={nameInputId}
                className="api-token-panel__input"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="예: Claude Desktop, 자동화 스크립트"
                maxLength={60}
                required
              />
            </label>

            <div className="api-token-panel__formGrid">
              <label className="api-token-panel__field" htmlFor={scopeSelectId}>
                <span>권한 범위</span>
                <select
                  id={scopeSelectId}
                  className="api-token-panel__select"
                  value={scopePreset}
                  onChange={(event) => setScopePreset(event.target.value as ScopePreset)}
                >
                  <option value="read_write">읽기 + 쓰기</option>
                  <option value="read_only">읽기 전용</option>
                </select>
              </label>

              <label className="api-token-panel__field" htmlFor={expirationSelectId}>
                <span>만료 기간</span>
                <select
                  id={expirationSelectId}
                  className="api-token-panel__select"
                  value={expirationPreset}
                  onChange={(event) => setExpirationPreset(event.target.value as ExpirationPreset)}
                >
                  <option value="never">만료 없음</option>
                  <option value="30">30일</option>
                  <option value="90">90일</option>
                  <option value="365">365일</option>
                </select>
              </label>
            </div>

            {actionError && (
              <p className="api-token-panel__feedback api-token-panel__feedback--error" role="alert">
                {actionError}
              </p>
            )}

            <div className="api-token-panel__formActions">
              <button
                type="submit"
                className="api-token-panel__action api-token-panel__action--primary"
                disabled={creating}
              >
                {creating ? "발급 중..." : "토큰 발급"}
              </button>
            </div>
          </form>

          <section className="api-token-panel__listCard" aria-label="발급된 API 토큰 목록">
            <div className="api-token-panel__sectionHeading">
              <h3>활성 토큰</h3>
              <span className="api-token-panel__countBadge">{tokens.length}개</span>
            </div>

            {loading && tokens.length === 0 && (
              <p className="api-token-panel__empty" role="status">
                토큰 목록을 불러오는 중입니다...
              </p>
            )}

            {loadError && (
              <div className="api-token-panel__errorBox" role="alert">
                <p>{loadError}</p>
                <button
                  type="button"
                  className="api-token-panel__action api-token-panel__action--secondary"
                  onClick={() => {
                    void fetchTokens();
                  }}
                >
                  다시 시도
                </button>
              </div>
            )}

            {!loading && !loadError && tokens.length === 0 && (
              <p className="api-token-panel__empty">
                발급된 API 토큰이 없습니다. 위 양식에서 첫 토큰을 발급하세요.
              </p>
            )}

            {tokens.length > 0 && (
              <ul className="api-token-panel__list">
                {tokens.map((token) => {
                  const isConfirming = confirmingRevokeId === token.id;
                  const isRevoking = revokingId === token.id;
                  return (
                    <li key={token.id} className="api-token-panel__item">
                      <div className="api-token-panel__itemMain">
                        <div className="api-token-panel__itemTop">
                          <strong className="api-token-panel__itemName">{token.name}</strong>
                          <code className="api-token-panel__prefix">{token.token_prefix}…</code>
                          <div className="api-token-panel__scopes">
                            {token.scopes.includes("read") && (
                              <span className="api-token-panel__scopeBadge">읽기</span>
                            )}
                            {token.scopes.includes("write") && (
                              <span className="api-token-panel__scopeBadge api-token-panel__scopeBadge--write">
                                쓰기
                              </span>
                            )}
                          </div>
                        </div>
                        <dl className="api-token-panel__meta">
                          <div>
                            <dt>생성</dt>
                            <dd>{formatKoreanDateTime(token.created_at, "-")}</dd>
                          </div>
                          <div>
                            <dt>마지막 사용</dt>
                            <dd>{formatKoreanDateTime(token.last_used_at, "미사용")}</dd>
                          </div>
                          <div>
                            <dt>만료</dt>
                            <dd>{formatKoreanDateTime(token.expires_at, "만료 없음")}</dd>
                          </div>
                        </dl>
                      </div>

                      <div className="api-token-panel__itemActions">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              className="api-token-panel__revokeConfirmBtn"
                              disabled={isRevoking}
                              onClick={() => {
                                void handleRevokeToken(token.id);
                              }}
                            >
                              {isRevoking ? "폐기 중..." : "정말 폐기"}
                            </button>
                            <button
                              type="button"
                              className="api-token-panel__cancelBtn"
                              disabled={isRevoking}
                              onClick={() => setConfirmingRevokeId(null)}
                            >
                              취소
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="api-token-panel__revokeBtn"
                            disabled={revokingId !== null}
                            onClick={() => setConfirmingRevokeId(token.id)}
                          >
                            폐기
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <footer className="api-token-panel__footer">
          <span className="api-token-panel__footerLabel">원본 API 명세</span>
          <div className="api-token-panel__footerLinks">
            <a href="/llms.txt" target="_blank" rel="noreferrer">
              /llms.txt
            </a>
            <a href="/api/docs.md" target="_blank" rel="noreferrer">
              /api/docs.md
            </a>
            <a href="/api/openapi.json" target="_blank" rel="noreferrer">
              /api/openapi.json
            </a>
          </div>
        </footer>
      </section>
    </div>
  );
}
