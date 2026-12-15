import { describe, expect, it } from "vitest";
import {
  HTML_PREVIEW_SANDBOX,
  applyThemeToHtmlDocument,
  decorateHtmlExternalLinks,
  extractHtmlDocumentTitle,
  isHtmlDocumentContent,
  prepareHtmlPreviewDocument,
} from "../src/lib/htmlPreview";

describe("htmlPreview utilities", () => {
  it("keeps sandbox policy free of script execution and same-origin privileges", () => {
    expect(HTML_PREVIEW_SANDBOX).toContain("allow-popups");
    expect(HTML_PREVIEW_SANDBOX).toContain("allow-popups-to-escape-sandbox");
    expect(HTML_PREVIEW_SANDBOX).not.toContain("allow-scripts");
    expect(HTML_PREVIEW_SANDBOX).not.toContain("allow-same-origin");
  });

  it("detects standalone HTML documents accurately", () => {
    expect(isHtmlDocumentContent("<!doctype html>\n<html lang=\"ko\"><body>Hi</body></html>")).toBe(true);
    expect(isHtmlDocumentContent("  \n<!DOCTYPE HTML>\n<body>Hi</body>")).toBe(true);
    expect(isHtmlDocumentContent("\uFEFF<!-- header -->\n<html lang=\"ko\"><body>Hi</body></html>")).toBe(true);
    expect(isHtmlDocumentContent("<html><body>Hi</body></html>")).toBe(true);

    expect(isHtmlDocumentContent("# 제목\n\n본문입니다.")).toBe(false);
    expect(isHtmlDocumentContent("```html\n<!doctype html>\n<html></html>\n```")).toBe(false);
    expect(isHtmlDocumentContent("<details><summary>더보기</summary>내용</details>")).toBe(false);
    expect(isHtmlDocumentContent("<html-custom>커스텀 태그</html-custom>")).toBe(false);
  });

  it("extracts and normalizes HTML document title", () => {
    expect(
      extractHtmlDocumentTitle("<head><title>Bain 의견 검토 &amp; 정리</title></head>")
    ).toBe("Bain 의견 검토 & 정리");
    expect(extractHtmlDocumentTitle("<head><title>  \n  </title></head>")).toBeNull();
    expect(extractHtmlDocumentTitle("<html><body>본문</body></html>")).toBeNull();
  });

  it("syncs data-theme attribute onto the opening html tag", () => {
    expect(
      applyThemeToHtmlDocument("<!doctype html>\n<html lang=\"ko\"><body></body></html>", "dark")
    ).toContain("<html lang=\"ko\" data-theme=\"dark\">");

    expect(
      applyThemeToHtmlDocument("<html><body></body></html>", "light")
    ).toContain("<html data-theme=\"light\">");

    expect(
      applyThemeToHtmlDocument("<html lang=\"ko\" data-theme=\"light\"><body></body></html>", "dark")
    ).toContain("<html lang=\"ko\" data-theme=\"dark\">");
  });

  it("opens external links in a new tab while preserving in-page anchor links", () => {
    const html = [
      "<a href=\"#s1\">차례 이동</a>",
      "<a href=\"guide.html\">상대 경로</a>",
      "<a href=\"https://example.com/report\">외부 링크</a>",
      "<a href=\"https://example.com/custom\" target=\"_self\">기존 타겟</a>",
    ].join("\n");

    const decorated = decorateHtmlExternalLinks(html);

    expect(decorated).toContain("<a href=\"#s1\">차례 이동</a>");
    expect(decorated).toContain("<a href=\"guide.html\">상대 경로</a>");
    expect(decorated).toContain(
      "<a href=\"https://example.com/report\" target=\"_blank\" rel=\"noopener noreferrer\">외부 링크</a>"
    );
    expect(decorated).toContain(
      "<a href=\"https://example.com/custom\" target=\"_self\" rel=\"noopener noreferrer\">기존 타겟</a>"
    );
  });

  it("prepares a complete HTML document with theme and external link attributes", () => {
    const doc = [
      "<!doctype html>",
      "<html lang=\"ko\">",
      "<head><style>:root[data-theme=\"dark\"]{color-scheme:dark}</style></head>",
      "<body><a href=\"#s1\">섹션 1</a><a href=\"https://example.com\">문서</a></body>",
      "</html>",
    ].join("\n");

    const prepared = prepareHtmlPreviewDocument(doc, "dark");

    expect(prepared).toContain("<html lang=\"ko\" data-theme=\"dark\">");
    expect(prepared).toContain("<a href=\"#s1\">섹션 1</a>");
    expect(prepared).toContain("<a href=\"https://example.com\" target=\"_blank\" rel=\"noopener noreferrer\">문서</a>");
  });
});
