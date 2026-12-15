import type { Theme } from "./theme";

export const HTML_PREVIEW_SANDBOX = "allow-popups allow-popups-to-escape-sandbox";

const HTML_DOCUMENT_START_PATTERN =
  /^(?:\uFEFF)?(?:\s*<!--[\s\S]*?-->)*\s*(?:<!doctype\s+html(?:\s[^>]*)?>|<html(?:\s[^>]*)?>)/i;

const HTML_OPEN_TAG_PATTERN = /<html(\s[^>]*)?>/i;
const DATA_THEME_ATTR_PATTERN = /\bdata-theme\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i;
const TITLE_TAG_PATTERN = /<title\b[^>]*>([\s\S]*?)<\/title>/i;
const EXTERNAL_ANCHOR_TAG_PATTERN =
  /<a\b([^>]*\bhref\s*=\s*(?:"https?:\/\/[^"]*"|'https?:\/\/[^']*')[^>]*)>/gi;

export function isHtmlDocumentContent(content: string): boolean {
  return HTML_DOCUMENT_START_PATTERN.test(content);
}

export function extractHtmlDocumentTitle(content: string): string | null {
  const match = TITLE_TAG_PATTERN.exec(content);
  if (!match) return null;

  const normalized = match[1]
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

  return normalized || null;
}

export function applyThemeToHtmlDocument(content: string, theme: Theme): string {
  return content.replace(HTML_OPEN_TAG_PATTERN, (_fullMatch, rawAttrs: string | undefined) => {
    const attrs = rawAttrs ?? "";
    if (DATA_THEME_ATTR_PATTERN.test(attrs)) {
      const updatedAttrs = attrs.replace(DATA_THEME_ATTR_PATTERN, `data-theme="${theme}"`);
      return `<html${updatedAttrs}>`;
    }
    if (!attrs) {
      return `<html data-theme="${theme}">`;
    }
    return `<html${attrs} data-theme="${theme}">`;
  });
}

export function decorateHtmlExternalLinks(content: string): string {
  return content.replace(EXTERNAL_ANCHOR_TAG_PATTERN, (_fullMatch, rawAttrs: string) => {
    let attrs = rawAttrs;
    if (!/\btarget\s*=/i.test(attrs)) {
      attrs += " target=\"_blank\"";
    }
    if (!/\brel\s*=/i.test(attrs)) {
      attrs += " rel=\"noopener noreferrer\"";
    }
    return `<a${attrs}>`;
  });
}

export function prepareHtmlPreviewDocument(content: string, theme: Theme): string {
  return decorateHtmlExternalLinks(applyThemeToHtmlDocument(content, theme));
}
