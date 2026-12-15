import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  HTML_PREVIEW_SANDBOX,
  extractHtmlDocumentTitle,
  isHtmlDocumentContent,
  prepareHtmlPreviewDocument,
} from "../lib/htmlPreview";
import { isSafeMarkdownHref } from "../lib/markdownTaskToggle";
import { type Theme, useTheme } from "../lib/theme";

export interface MarkdownPreviewProps {
  content: string;
  interactive?: boolean;
  onToggleTask?: (taskIndex: number) => void;
  emptyText?: string;
  className?: string;
  theme?: Theme;
}

export function MarkdownPreview({
  content,
  interactive = false,
  onToggleTask,
  emptyText = "빈 본문입니다.",
  className = "",
  theme,
}: MarkdownPreviewProps) {
  const { theme: activeTheme } = useTheme();
  const resolvedTheme = theme ?? activeTheme;

  if (!content.trim()) {
    return (
      <div className={`markdown-preview ${className}`.trim()}>
        <p className="markdown-preview__empty">{emptyText}</p>
      </div>
    );
  }

  if (isHtmlDocumentContent(content)) {
    const iframeTitle = extractHtmlDocumentTitle(content) ?? "HTML 문서 미리보기";
    const srcDoc = prepareHtmlPreviewDocument(content, resolvedTheme);

    return (
      <div className={`html-preview ${className}`.trim()}>
        <iframe
          className="html-preview__frame"
          title={iframeTitle}
          sandbox={HTML_PREVIEW_SANDBOX}
          srcDoc={srcDoc}
          referrerPolicy="no-referrer"
        />
      </div>
    );
  }

  let checkboxIndex = 0;

  return (
    <div className={`markdown-preview ${className}`.trim()}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            if (!isSafeMarkdownHref(href)) {
              return <span>{children}</span>;
            }
            const trimmedHref = href?.trim() ?? "";
            const isInPageHash = trimmedHref.startsWith("#");
            return (
              <a
                href={trimmedHref}
                target={isInPageHash ? undefined : "_blank"}
                rel={isInPageHash ? undefined : "noopener noreferrer"}
              >
                {children}
              </a>
            );
          },
          input({ type, checked }) {
            if (type !== "checkbox") {
              return <input type={type} readOnly />;
            }

            const currentIndex = checkboxIndex;
            checkboxIndex += 1;
            const canToggle = interactive && Boolean(onToggleTask);

            return (
              <input
                type="checkbox"
                checked={Boolean(checked)}
                disabled={!canToggle}
                aria-label={`할 일 항목 ${currentIndex + 1}`}
                onChange={() => {
                  if (canToggle && onToggleTask) {
                    onToggleTask(currentIndex);
                  }
                }}
              />
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
