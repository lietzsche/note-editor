import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import {
  ApiTokenPanel,
  buildEnvSnippet,
  buildLlmIntegrationPrompt,
} from "../src/components/ApiTokenPanel";
import { NotesPageLayout } from "../src/components/NotesPageLayout";
import { styles } from "../src/pages/notesPageStyles";

const noop = () => {};

describe("ApiTokenPanel", () => {
  it("returns empty markup when closed", () => {
    const html = renderToStaticMarkup(
      <ApiTokenPanel
        isOpen={false}
        onClose={noop}
        onOpenApiDocs={noop}
      />
    );
    expect(html).toBe("");
  });

  it("renders dialog accessibility attributes, creation form, empty state, and spec links when open", () => {
    const html = renderToStaticMarkup(
      <ApiTokenPanel
        isOpen
        onClose={noop}
        onOpenApiDocs={noop}
        initialTokens={[]}
      />
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="api-token-panel-title"');
    expect(html).toContain("API 토큰 관리");
    expect(html).toContain("API 명세 보기");
    expect(html).toContain("예: Claude Desktop, 자동화 스크립트");
    expect(html).toContain("읽기 + 쓰기");
    expect(html).toContain("읽기 전용");
    expect(html).toContain("만료 없음");
    expect(html).toContain("30일");
    expect(html).toContain("90일");
    expect(html).toContain("365일");
    expect(html).toContain("토큰 발급");
    expect(html).toContain("발급된 API 토큰이 없습니다.");
    expect(html).toContain('href="/llms.txt"');
    expect(html).toContain('href="/api/docs.md"');
    expect(html).toContain('href="/api/openapi.json"');
  });

  it("renders active tokens with masked prefix, scope badges, and revoke button", () => {
    const html = renderToStaticMarkup(
      <ApiTokenPanel
        isOpen
        onClose={noop}
        onOpenApiDocs={noop}
        initialTokens={[
          {
            id: "tok-1",
            name: "Claude Desktop",
            token_prefix: "ne_abcdef1",
            scopes: ["read", "write"],
            last_used_at: null,
            expires_at: null,
            created_at: "2026-11-30T00:00:00.000Z",
          },
          {
            id: "tok-2",
            name: "Read-only Sync",
            token_prefix: "ne_9876543",
            scopes: ["read"],
            last_used_at: "2026-11-30T01:00:00.000Z",
            expires_at: "2026-12-30T00:00:00.000Z",
            created_at: "2026-11-29T00:00:00.000Z",
          },
        ]}
      />
    );

    expect(html).toContain("2개");
    expect(html).toContain("Claude Desktop");
    expect(html).toContain("ne_abcdef1…");
    expect(html).toContain("Read-only Sync");
    expect(html).toContain("ne_9876543…");
    expect(html).toContain("읽기");
    expect(html).toContain("쓰기");
    expect(html).toContain("미사용");
    expect(html).toContain("폐기");
  });

  it("renders the one-time token reveal banner with .env and env-var LLM prompt copy actions", () => {
    const html = renderToStaticMarkup(
      <ApiTokenPanel
        isOpen
        onClose={noop}
        onOpenApiDocs={noop}
        initialTokens={[]}
        initialCreatedToken={{
          id: "tok-new",
          name: "Automation Bot",
          token_prefix: "ne_1122334",
          scopes: ["read", "write"],
          last_used_at: null,
          expires_at: null,
          created_at: "2026-11-30T00:00:00.000Z",
          token: "ne_11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff",
        }}
      />
    );

    expect(html).toContain("새 API 토큰이 발급되었습니다: Automation Bot");
    expect(html).toContain("$NOTE_API_TOKEN");
    expect(html).toContain(
      "ne_11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff"
    );
    expect(html).toContain("토큰 복사");
    expect(html).toContain(".env 복사");
    expect(html).toContain("LLM 프롬프트 복사");
    expect(html).not.toContain("토큰 포함 프롬프트 복사");
  });
});

describe("buildEnvSnippet & buildLlmIntegrationPrompt", () => {
  it("builds a .env snippet with normalized base URL and token", () => {
    const snippet = buildEnvSnippet("https://notes.example.com/", "ne_testtoken123");

    expect(snippet).toBe(
      "NOTE_API_BASE_URL=https://notes.example.com\nNOTE_API_TOKEN=ne_testtoken123"
    );
  });

  it("references $NOTE_API_TOKEN env var and forbids printing the secret in LLM responses", () => {
    const prompt = buildLlmIntegrationPrompt("https://notes.example.com/");

    expect(prompt).toContain("https://notes.example.com/api/docs.md");
    expect(prompt).toContain("https://notes.example.com/api/openapi.json");
    expect(prompt).toContain("Authorization: Bearer $NOTE_API_TOKEN");
    expect(prompt).toContain("절대 출력하지 마");
  });
});

describe("NotesPageLayout API button wiring", () => {
  it("renders the API token management button in the sidebar footer", () => {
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
      onOpenApiTokens: noop,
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
    };

    const html = renderToStaticMarkup(<NotesPageLayout {...layoutProps} />);
    expect(html).toContain('aria-label="API 토큰 관리"');
    expect(html).toContain(">API<");
  });
});
