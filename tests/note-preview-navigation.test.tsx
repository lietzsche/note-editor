import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Note } from "../src/lib/api";
import {
  getAdjacentNotes,
  getPreviewKeyboardDirection,
  resolvePreviewSwipeDirection,
} from "../src/lib/notePreviewNavigation";
import { PreviewChapterNav } from "../src/components/PreviewChapterNav";
import { EditorMarkdownToolbar } from "../src/components/EditorMarkdownToolbar";
import { NotesPageLayout } from "../src/components/NotesPageLayout";
import { styles } from "../src/pages/notesPageStyles";
import type { ComponentProps } from "react";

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

  it("resolves horizontal swipe gestures to next/prev while ignoring short or vertical drags", () => {
    // 왼쪽으로 밀기 -> 다음편
    expect(resolvePreviewSwipeDirection({ x: 240, y: 300 }, { x: 140, y: 310 })).toBe("next");
    // 오른쪽으로 밀기 -> 이전편
    expect(resolvePreviewSwipeDirection({ x: 100, y: 300 }, { x: 200, y: 295 })).toBe("prev");
    // 짧은 드래그 -> 무시
    expect(resolvePreviewSwipeDirection({ x: 100, y: 300 }, { x: 130, y: 300 })).toBeNull();
    // 세로 스크롤(대각선 포함) -> 무시
    expect(resolvePreviewSwipeDirection({ x: 200, y: 200 }, { x: 120, y: 320 })).toBeNull();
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

describe("EditorMarkdownToolbar preview navigation & refresh", () => {
  it("renders compact previous/next buttons, position counter, and refresh button on desktop", () => {
    const html = renderToStaticMarkup(
      <EditorMarkdownToolbar
        onApplyFormat={() => {}}
        isMobile={false}
        editorMode="preview"
        onEditorModeChange={() => {}}
        onRefresh={() => {}}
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
    expect(html).toContain('aria-label="미리보기 새로고침"');
  });

  it("replaces top previous/next buttons with swipe hint on mobile while keeping refresh button", () => {
    const html = renderToStaticMarkup(
      <EditorMarkdownToolbar
        onApplyFormat={() => {}}
        isMobile
        editorMode="preview"
        onEditorModeChange={() => {}}
        onRefresh={() => {}}
        previewNav={{
          currentIndex: 1,
          totalCount: 3,
          hasPrev: true,
          hasNext: true,
          prevTitle: "1화. 시작",
          nextTitle: "3화. 결말",
          onPrev: () => {},
          onNext: () => {},
        }}
      />
    );

    expect(html).toContain("2 / 3");
    expect(html).toContain("좌우 스와이프");
    expect(html).not.toContain('aria-label="이전편"');
    expect(html).not.toContain('aria-label="다음편"');
    expect(html).toContain('aria-label="미리보기 새로고침"');
  });
});

describe("Sidebar refresh button", () => {
  it("renders a refresh button in the sidebar note list header when onRefresh is provided", () => {
    const noop = () => {};
    const layoutProps: ComponentProps<typeof NotesPageLayout> = {
      styles,
      isMobile: false,
      mobilePanel: "notes",
      setMobilePanel: noop,
      showGroupsPanel: true,
      showNotesPanel: true,
      showEditorPanel: true,
      username: "tester",
      groups: [],
      selectedGroupId: null,
      isTrashView: false,
      currentGroupLabel: "전체 노트",
      defaultGroupId: null,
      defaultGroupName: "미분류",
      groupListStatusLabel: "",
      noteListStatusLabel: "",
      notes: [],
      totalNotesCount: 0,
      notesLoadState: "ready",
      selectedNote: null,
      searchQuery: "",
      selectedNoteGroupValue: "",
      title: "",
      content: "",
      saveLabel: "저장됨",
      saveStatus: "saved",
      selectedNoteDeletedAtLabel: null,
      charCount: 0,
      countStatus: "count-ready",
      newGroupName: "",
      groupReorderBusy: false,
      noteReorderBusy: false,
      dialogMode: null,
      dialogTitle: "",
      dialogDescription: "",
      primaryDialogLabel: "",
      isConflictDialog: false,
      conflictNote: null,
      hasPendingAction: false,
      perfDebugEnabled: false,
      perfSamples: [],
      onLogout: noop,
      onOpenGuide: noop,
      onOpenAccountSecurity: noop,
      onSelectGroup: noop,
      onRenameGroup: noop,
      onDeleteGroup: noop,
      onReorderGroups: noop,
      onCreateGroup: noop,
      onNewGroupNameChange: noop,
      onCreateNote: noop,
      onSearchQueryChange: noop,
      onClearSearch: noop,
      onSelectNote: noop,
      onDeleteNote: noop,
      onRestoreNote: noop,
      onPermanentDeleteNote: noop,
      onMoveNoteGroup: noop,
      onReorderNotes: noop,
      onTitleChange: noop,
      onContentChange: noop,
      onMoveSelectedNoteGroup: noop,
      onRetrySave: noop,
      onOpenConflictDialog: noop,
      onCopy: noop,
      onDialogPrimaryAction: noop,
      onDialogDiscardAction: noop,
      onDialogCancelAction: noop,
      shareInfo: null,
      shareLoading: false,
      shareError: null,
      onShareToggle: noop,
      zenMode: false,
      onToggleZenMode: noop,
      onRefresh: noop,
    };

    const html = renderToStaticMarkup(<NotesPageLayout {...layoutProps} />);
    expect(html).toContain('aria-label="노트 새로고침"');

    const note1 = makeNote("n1", "1화. 시작", 0);
    const desktopOpenPreview = renderToStaticMarkup(
      <NotesPageLayout
        {...layoutProps}
        notes={[note1]}
        totalNotesCount={1}
        selectedNote={note1}
        title={note1.title}
        content={note1.content}
        editorMode="preview"
        onEditorModeChange={noop}
        isSidebarCollapsed={false}
      />
    );
    expect(desktopOpenPreview).toContain('aria-label="노트 새로고침"');
    expect(desktopOpenPreview).not.toContain('aria-label="미리보기 새로고침"');

    const desktopCollapsedPreview = renderToStaticMarkup(
      <NotesPageLayout
        {...layoutProps}
        notes={[note1]}
        totalNotesCount={1}
        selectedNote={note1}
        title={note1.title}
        content={note1.content}
        editorMode="preview"
        onEditorModeChange={noop}
        isSidebarCollapsed
        showNotesPanel={false}
      />
    );
    expect(desktopCollapsedPreview).not.toContain('aria-label="노트 새로고침"');
    expect(desktopCollapsedPreview).toContain('aria-label="미리보기 새로고침"');
  });

  it("applies full-width preview container class for markdown notes and html class for HTML documents", () => {
    const noop = () => {};
    const markdownNote = makeNote("n1", "마크다운 노트", 0);
    const htmlNote: Note = {
      ...makeNote("n2", "HTML 문서", 1),
      content: "<!doctype html><html><body><h1>리포트</h1></body></html>",
    };

    const baseLayoutProps: ComponentProps<typeof NotesPageLayout> = {
      styles,
      isMobile: false,
      mobilePanel: "editor",
      setMobilePanel: noop,
      showGroupsPanel: true,
      showNotesPanel: true,
      showEditorPanel: true,
      username: "tester",
      groups: [],
      selectedGroupId: null,
      isTrashView: false,
      currentGroupLabel: "전체 노트",
      defaultGroupId: null,
      defaultGroupName: "미분류",
      groupListStatusLabel: "",
      noteListStatusLabel: "",
      notes: [markdownNote, htmlNote],
      totalNotesCount: 2,
      notesLoadState: "ready",
      selectedNote: markdownNote,
      searchQuery: "",
      selectedNoteGroupValue: "",
      title: markdownNote.title,
      content: markdownNote.content,
      saveLabel: "저장됨",
      saveStatus: "saved",
      selectedNoteDeletedAtLabel: null,
      charCount: markdownNote.content.length,
      countStatus: "count-ready",
      newGroupName: "",
      groupReorderBusy: false,
      noteReorderBusy: false,
      dialogMode: null,
      dialogTitle: "",
      dialogDescription: "",
      primaryDialogLabel: "",
      isConflictDialog: false,
      conflictNote: null,
      hasPendingAction: false,
      perfDebugEnabled: false,
      perfSamples: [],
      onLogout: noop,
      onOpenGuide: noop,
      onOpenAccountSecurity: noop,
      onSelectGroup: noop,
      onRenameGroup: noop,
      onDeleteGroup: noop,
      onReorderGroups: noop,
      onCreateGroup: noop,
      onNewGroupNameChange: noop,
      onCreateNote: noop,
      onSearchQueryChange: noop,
      onClearSearch: noop,
      onSelectNote: noop,
      onDeleteNote: noop,
      onRestoreNote: noop,
      onPermanentDeleteNote: noop,
      onMoveNoteGroup: noop,
      onReorderNotes: noop,
      onTitleChange: noop,
      onContentChange: noop,
      onMoveSelectedNoteGroup: noop,
      onRetrySave: noop,
      onOpenConflictDialog: noop,
      onCopy: noop,
      onDialogPrimaryAction: noop,
      onDialogDiscardAction: noop,
      onDialogCancelAction: noop,
      shareInfo: null,
      shareLoading: false,
      shareError: null,
      onShareToggle: noop,
      zenMode: false,
      onToggleZenMode: noop,
      editorMode: "preview",
      onEditorModeChange: noop,
    };

    const markdownPreviewHtml = renderToStaticMarkup(
      <NotesPageLayout {...baseLayoutProps} />
    );
    expect(markdownPreviewHtml).toContain('class="markdown-preview-container--full-width"');
    expect(markdownPreviewHtml).not.toContain('class="markdown-preview-container--html"');
    expect(markdownPreviewHtml).toContain('class="preview-chapter-nav"');

    const htmlPreviewMarkup = renderToStaticMarkup(
      <NotesPageLayout
        {...baseLayoutProps}
        selectedNote={htmlNote}
        title={htmlNote.title}
        content={htmlNote.content}
      />
    );
    expect(htmlPreviewMarkup).toContain('class="markdown-preview-container--html"');
    expect(htmlPreviewMarkup).not.toContain('class="markdown-preview-container--full-width"');
  });
});
