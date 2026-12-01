import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Note } from "../src/lib/api";
import {
  getAdjacentNotes,
  getPreviewKeyboardDirection,
} from "../src/lib/notePreviewNavigation";
import { PreviewChapterNav } from "../src/components/PreviewChapterNav";
import { EditorMarkdownToolbar } from "../src/components/EditorMarkdownToolbar";

function makeNote(id: string, title: string, sortOrder: number): Note {
  return {
    id,
    title,
    content: `${title} 본문`,
    group_id: "g1",
    sort_order: sortOrder,
    updated_at: "2026-11-30T00:00:00.000Z",
  };
}

describe("notePreviewNavigation helpers", () => {
  const notes = [
    makeNote("n1", "1화. 시작", 0),
    makeNote("n2", "2화. 전개", 1),
    makeNote("n3", "3화. 결말", 2),
  ];

  it("resolves previous and next notes for first, middle, and last items", () => {
    const first = getAdjacentNotes(notes, "n1");
    expect(first.currentIndex).toBe(0);
    expect(first.totalCount).toBe(3);
    expect(first.prevNote).toBeNull();
    expect(first.nextNote?.id).toBe("n2");

    const middle = getAdjacentNotes(notes, "n2");
    expect(middle.currentIndex).toBe(1);
    expect(middle.prevNote?.id).toBe("n1");
    expect(middle.nextNote?.id).toBe("n3");

    const last = getAdjacentNotes(notes, "n3");
    expect(last.currentIndex).toBe(2);
    expect(last.prevNote?.id).toBe("n2");
    expect(last.nextNote).toBeNull();
  });

  it("handles missing selection or empty list cleanly", () => {
    expect(getAdjacentNotes([], "n1")).toEqual({
      currentIndex: -1,
      totalCount: 0,
      prevNote: null,
      nextNote: null,
    });
    expect(getAdjacentNotes(notes, "unknown")).toEqual({
      currentIndex: -1,
      totalCount: 3,
      prevNote: null,
      nextNote: null,
    });
  });

  it("maps Alt+ArrowLeft and Alt+ArrowRight to prev/next only without extra modifiers", () => {
    expect(
      getPreviewKeyboardDirection({
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        key: "ArrowLeft",
      })
    ).toBe("prev");

    expect(
      getPreviewKeyboardDirection({
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        key: "ArrowRight",
      })
    ).toBe("next");

    expect(
      getPreviewKeyboardDirection({
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        key: "ArrowRight",
      })
    ).toBeNull();

    expect(
      getPreviewKeyboardDirection({
        altKey: true,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        key: "ArrowRight",
      })
    ).toBeNull();
  });
});

describe("PreviewChapterNav", () => {
  const n1 = makeNote("n1", "1화. 시작", 0);
  const n2 = makeNote("n2", "2화. 전개", 1);
  const n3 = makeNote("n3", "3화. 결말", 2);
  const noop = () => {};

  it("returns empty markup when there is only one note", () => {
    const html = renderToStaticMarkup(
      <PreviewChapterNav
        currentIndex={0}
        totalCount={1}
        prevNote={null}
        nextNote={null}
        onSelectNote={noop}
      />
    );
    expect(html).toBe("");
  });

  it("renders both previous and next chapter buttons with titles and counter", () => {
    const html = renderToStaticMarkup(
      <PreviewChapterNav
        currentIndex={1}
        totalCount={3}
        prevNote={n1}
        nextNote={n3}
        onSelectNote={noop}
      />
    );

    expect(html).toContain('aria-label="이전편 및 다음편 이동"');
    expect(html).toContain("2 / 3");
    expect(html).toContain("← 이전편");
    expect(html).toContain("1화. 시작");
    expect(html).toContain("다음편 →");
    expect(html).toContain("3화. 결말");
  });

  it("shows boundary labels on first and last notes", () => {
    const firstHtml = renderToStaticMarkup(
      <PreviewChapterNav
        currentIndex={0}
        totalCount={3}
        prevNote={null}
        nextNote={n2}
        onSelectNote={noop}
      />
    );
    expect(firstHtml).toContain("첫 번째 글입니다");
    expect(firstHtml).toContain("2화. 전개");

    const lastHtml = renderToStaticMarkup(
      <PreviewChapterNav
        currentIndex={2}
        totalCount={3}
        prevNote={n2}
        nextNote={null}
        onSelectNote={noop}
      />
    );
    expect(lastHtml).toContain("2화. 전개");
    expect(lastHtml).toContain("마지막 글입니다");
  });
});

describe("EditorMarkdownToolbar preview navigation", () => {
  it("renders compact previous/next buttons and position counter in preview mode", () => {
    const html = renderToStaticMarkup(
      <EditorMarkdownToolbar
        onApplyFormat={() => {}}
        editorMode="preview"
        onEditorModeChange={() => {}}
        previewNav={{
          currentIndex: 0,
          totalCount: 3,
          hasPrev: false,
          hasNext: true,
          nextTitle: "2화. 전개",
          onPrev: () => {},
          onNext: () => {},
        }}
      />
    );

    expect(html).toContain("preview-toolbar-nav");
    expect(html).toContain("← 이전편");
    expect(html).toContain("1 / 3");
    expect(html).toContain("다음편 →");
    expect(html).toContain('aria-label="이전편"');
    expect(html).toContain('aria-label="다음편"');
  });
});
