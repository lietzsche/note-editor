import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ApiDocsPage from "../src/pages/ApiDocsPage";
import { buildLlmIntegrationPrompt } from "../src/components/ApiTokenPanel";

describe("public API docs page (/api-docs)", () => {
  const customOrigin = "https://note.example.com";

  it("renders LLM entry points, prompt, curl examples, endpoints, errors, and login link when unauthenticated", () => {
    const html = renderToStaticMarkup(
      <ApiDocsPage isAuthenticated={false} username={null} baseUrl={customOrigin} />
    );

    expect(html).toContain("Developer &amp; LLM API");
    expect(html).toContain(`${customOrigin}/llms.txt`);
    expect(html).toContain(`${customOrigin}/api/docs.md`);
    expect(html).toContain(`${customOrigin}/api/openapi.json`);
    expect(html).toContain("URL 복사");
    expect(html).toContain("원본 열기");

    const escapedPrompt = buildLlmIntegrationPrompt(customOrigin)
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    expect(html).toContain(escapedPrompt);
    expect(html).toContain("프롬프트 복사");

    expect(html).toContain("Authorization: Bearer $NOTE_API_TOKEN");
    expect(html).toContain("/api/auth/me");
    expect(html).toContain("/api/notes");
    expect(html).toContain("/api/notes/:id");
    expect(html).toContain("/api/notes/:id/group");
    expect(html).toContain("/api/notes/reorder");
    expect(html).toContain("/api/notes/:id/restore");
    expect(html).toContain("/api/notes/:id/permanent");
    expect(html).toContain("/api/groups");
    expect(html).toContain("/api/groups/:id");
    expect(html).toContain("/api/groups/reorder");
    expect(html).toContain("/api/notes/:id/share");
    expect(html).toContain("/api/shared/:shareToken");

    expect(html).toContain("UNAUTHORIZED");
    expect(html).toContain("INSUFFICIENT_SCOPE");
    expect(html).toContain("VALIDATION");
    expect(html).toContain("BAD_JSON");
    expect(html).toContain("CONFLICT");
    expect(html).toContain("NOT_FOUND");
    expect(html).toContain("FORBIDDEN");
    expect(html).toContain("LIMIT");

    expect(html).toContain('href="/guide"');
    expect(html).toContain("사용 가이드");
    expect(html).toContain('href="/login"');
    expect(html).toContain("로그인");
    expect(html).not.toContain("노트로 돌아가기");
  });

  it("renders return-to-notes navigation and username pill when authenticated", () => {
    const html = renderToStaticMarkup(
      <ApiDocsPage isAuthenticated username="alice" baseUrl={`${customOrigin}/`} />
    );

    expect(html).toContain("@alice");
    expect(html).toContain('href="/"');
    expect(html).toContain("노트로 돌아가기");
    expect(html).not.toContain('href="/login"');
    expect(html).toContain(`${customOrigin}/api/docs.md`);
    expect(html).not.toContain(`${customOrigin}//api/docs.md`);
  });
});
