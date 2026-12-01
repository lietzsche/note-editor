import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { NotesPageLayout } from "../src/components/NotesPageLayout";
import { SortableGroupList } from "../src/components/SortableGroupList";
import {
  DEFAULT_PREVIEW_MODE_STORAGE_KEY,
  readStorageBoolean,
  writeStorageBoolean,
} from "../src/lib/panelCollapseState";
import { styles } from "../src/pages/notesPageStyles";

const noop = () => {};

function createLayoutProps(
  overrides: Partial<ComponentProps<typeof NotesPageLayout>> = {}
): ComponentProps<typeof NotesPageLayout> {
  return {
    styles,
    isMobile: false,
    mobilePanel: "notes",
    setMobilePanel: noop,
    showGroupsPanel: true,
    showNotesPanel: true,
    showEditorPanel: true,
    username: "personal",
    accounts: [{ userId: "u1", username: "personal", isActive: true }],
    startupNoteId: null,
    startupGroupId: null,
    groups: [
      { id: "g-default", name: "미분류", position: 0 },
      { id: "g-novel", name: "소설", position: 1 },
    ],
    selectedGroupId: null,
    isTrashView: false,
    currentGroupLabel: "전체 노트",
    defaultGroupId: "g-default",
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
    onToggleStartupGroup: noop,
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
    onToggleSidebar: noop,
    autoFocusMode: false,
    autoFocusEnabled: true,
    onAutoFocusEnabledChange: noop,
    defaultPreviewEnabled: true,
    onDefaultPreviewEnabledChange: noop,
    onSwitchAccount: noop,
    onRequestAddAccount: noop,
    onLogoutAll: noop,
    ...overrides,
  };
}

describe("SortableGroupList startup group toggle", () => {
  const sampleGroups = [
    { id: "g-default", name: "미분류", position: 0 },
    { id: "g-novel", name: "소설", position: 1 },
  ];

  it("renders inactive startup group toggles for both default and custom groups", () => {
    const html = renderToStaticMarkup(
      <SortableGroupList
        groups={sampleGroups}
        selectedGroupId={null}
        startupGroupId={null}
        defaultGroupName="미분류"
        onSelectGroup={noop}
        onRenameGroup={noop}
        onDeleteGroup={noop}
        onToggleStartupGroup={noop}
        onReorder={noop}
      />
    );

    expect(html).toContain('aria-label="소설 시작 그룹으로 설정"');
    expect(html).toContain('aria-label="미분류 시작 그룹으로 설정"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("☆");
  });

  it("renders active startup group toggle with filled star and pressed state", () => {
    const novelActiveHtml = renderToStaticMarkup(
      <SortableGroupList
        groups={sampleGroups}
        selectedGroupId={null}
        startupGroupId="g-novel"
        defaultGroupName="미분류"
        onSelectGroup={noop}
        onRenameGroup={noop}
        onDeleteGroup={noop}
        onToggleStartupGroup={noop}
        onReorder={noop}
      />
    );

    expect(novelActiveHtml).toContain('aria-label="소설 시작 그룹 해제"');
    expect(novelActiveHtml).toContain('aria-pressed="true"');
    expect(novelActiveHtml).toContain("★");
    expect(novelActiveHtml).toContain('aria-label="미분류 시작 그룹으로 설정"');

    const defaultActiveHtml = renderToStaticMarkup(
      <SortableGroupList
        groups={sampleGroups}
        selectedGroupId={null}
        startupGroupId="g-default"
        defaultGroupName="미분류"
        onSelectGroup={noop}
        onRenameGroup={noop}
        onDeleteGroup={noop}
        onToggleStartupGroup={noop}
        onReorder={noop}
      />
    );

    expect(defaultActiveHtml).toContain('aria-label="미분류 시작 그룹 해제"');
    expect(defaultActiveHtml).toContain('aria-pressed="true"');
    expect(defaultActiveHtml).toContain('aria-label="소설 시작 그룹으로 설정"');
  });
});

describe("NotesPageLayout default preview preference", () => {
  it("renders 기본 미리보기 checkbox in desktop account popover", () => {
    const html = renderToStaticMarkup(
      <NotesPageLayout
        {...createLayoutProps({
          isMobile: false,
          defaultPreviewEnabled: true,
          onDefaultPreviewEnabledChange: noop,
        })}
      />
    );

    expect(html).toContain("기본 미리보기");
    expect(html).toContain('title="노트를 열 때 미리보기 모드로 먼저 표시"');
    expect(html).toContain('checked=""');
  });

  it("renders 기본 미리보기 checkbox in mobile groups footer", () => {
    const html = renderToStaticMarkup(
      <NotesPageLayout
        {...createLayoutProps({
          isMobile: true,
          mobilePanel: "groups",
          showGroupsPanel: true,
          showNotesPanel: false,
          showEditorPanel: false,
          defaultPreviewEnabled: false,
          onDefaultPreviewEnabledChange: noop,
        })}
      />
    );

    expect(html).toContain("기본 미리보기");
    expect(html).toContain('title="노트를 열 때 미리보기 모드로 먼저 표시"');
    expect(html).not.toContain('checked=""');
  });
});

describe("DEFAULT_PREVIEW_MODE_STORAGE_KEY", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error restore undefined window in node env
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it("defaults to true when storage is absent or unset, and respects stored false", () => {
    expect(DEFAULT_PREVIEW_MODE_STORAGE_KEY).toBe("note-editor:default-preview-mode");
    expect(readStorageBoolean(DEFAULT_PREVIEW_MODE_STORAGE_KEY, true)).toBe(true);

    const store = new Map<string, string>();
    globalThis.window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
      },
    } as unknown as Window & typeof globalThis;

    expect(readStorageBoolean(DEFAULT_PREVIEW_MODE_STORAGE_KEY, true)).toBe(true);

    writeStorageBoolean(DEFAULT_PREVIEW_MODE_STORAGE_KEY, false);
    expect(readStorageBoolean(DEFAULT_PREVIEW_MODE_STORAGE_KEY, true)).toBe(false);

    writeStorageBoolean(DEFAULT_PREVIEW_MODE_STORAGE_KEY, true);
    expect(readStorageBoolean(DEFAULT_PREVIEW_MODE_STORAGE_KEY, true)).toBe(true);
  });
});
