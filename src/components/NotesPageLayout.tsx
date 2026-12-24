import {
  useEffect,
  useRef,
  useState,
  type ChangeEventHandler,
  type CSSProperties,
  type FormEventHandler,
  type ReactNode,
} from "react";
import type { AccountSummary, Group, Note } from "../lib/api";
import {
  buildSearchPreviews,
  countMatchRanges,
  findMatchRange,
  splitHighlightSegments,
} from "../lib/noteSearchHighlight";
import { AccountSwitcherSection } from "./AccountSwitcher";
import { CharacterCountIndicator } from "./CharacterCountIndicator";
import { EditorMarkdownToolbar } from "./EditorMarkdownToolbar";
import { EditorMoreMenu } from "./EditorMoreMenu";
import { MarkdownPreview } from "./MarkdownPreview";
import { PreviewChapterNav } from "./PreviewChapterNav";
import { PerformanceDebugPanel } from "./PerformanceDebugPanel";
import { ShareStatusPanel } from "./ShareStatusPanel";
import { SortableGroupList } from "./SortableGroupList";
import { SortableNoteList } from "./SortableNoteList";
import { TRASH_NOTES_SCOPE_KEY } from "../lib/noteCache";
import {
  getAdjacentNotes,
  isInsideHorizontallyScrollable,
  resolvePreviewSwipeDirection,
  type TouchPoint,
} from "../lib/notePreviewNavigation";
import { isHtmlDocumentContent } from "../lib/htmlPreview";
import type { MarkdownFormatType } from "../lib/markdownFormat";
import ThemeToggle from "./ThemeToggle";
import "../styles/slim-sidebar.css";
import type { PerfSample } from "../lib/performanceDebug";
import { useModalFocus } from "../lib/useModalFocus";
import { useBackHandler } from "../lib/useBackHandler";

type MobilePanel = "groups" | "notes" | "editor";
type CountStatus = "count-ready" | "count-stale";

/**
 * 계정 팝오버에서 blur가 발생했을 때 닫아야 하는지 판단한다.
 * 라벨 텍스트("자동 집중" 등) 클릭 시 relatedTarget이 null이 되므로
 * 실제로 팝오버 바깥의 포커스 가능 요소로 포커스가 이동했을 때만 닫는다.
 */
export function shouldCloseAccountMenuOnBlur(
  containerContains: (node: Node) => boolean,
  relatedTarget: Node | null
): boolean {
  return Boolean(relatedTarget && !containerContains(relatedTarget));
}

type Props = {
  styles: Record<string, CSSProperties>;
  isMobile: boolean;
  mobilePanel: MobilePanel;
  setMobilePanel: (panel: MobilePanel) => void;
  showGroupsPanel: boolean;
  showNotesPanel: boolean;
  showEditorPanel: boolean;
  username: string;
  groups: Group[];
  selectedGroupId: string | null;
  isTrashView: boolean;
  currentGroupLabel: string;
  defaultGroupId: string | null;
  defaultGroupName: string;
  groupListStatusLabel: string;
  noteListStatusLabel: string;
  notes: Note[];
  totalNotesCount: number;
  notesLoadState: "idle" | "loading" | "refreshing" | "ready" | "error";
  selectedNote: Note | null;
  searchQuery: string;
  selectedNoteGroupValue: string;
  title: string;
  content: string;
  saveLabel: string;
  saveStatus: "saved" | "saving" | "error" | "dirty" | "conflict";
  selectedNoteDeletedAtLabel: string | null;
  charCount: number;
  countStatus: CountStatus;
  newGroupName: string;
  groupReorderBusy: boolean;
  noteReorderBusy: boolean;
  dialogMode: "transition" | "conflict" | null;
  dialogTitle: string;
  dialogDescription: string;
  primaryDialogLabel: string;
  isConflictDialog: boolean;
  conflictNote: Note | null;
  hasPendingAction: boolean;
  perfDebugEnabled: boolean;
  perfSamples: PerfSample[];
  searchContextVisible?: boolean;
  showAdminConsoleButton?: boolean;
  passwordChangeRequired?: boolean;
  onLogout: () => void;
  onOpenGuide?: () => void;
  onOpenApiTokens?: () => void;
  onOpenAccountSecurity: () => void;
  onOpenAdminConsole?: () => void;
  onSelectGroup: (groupId: string | null) => void;
  onRenameGroup: (groupId: string, groupName: string) => void;
  onDeleteGroup: (groupId: string, groupName: string) => void;
  onReorderGroups: (nextGroups: Group[]) => void;
  onCreateGroup: FormEventHandler<HTMLFormElement>;
  onNewGroupNameChange: ChangeEventHandler<HTMLInputElement>;
  onCreateNote: () => void;
  onSearchQueryChange: ChangeEventHandler<HTMLInputElement>;
  onClearSearch: () => void;
  onSelectNote: (note: Note) => void;
  onDeleteNote: (noteId: string) => void;
  onRestoreNote: (noteId: string) => void;
  onPermanentDeleteNote: (noteId: string) => void;
  onMoveNoteGroup: (note: Note, groupId: string | null) => void;
  onReorderNotes: (nextNotes: Note[]) => void;
  onTitleChange: ChangeEventHandler<HTMLInputElement>;
  onContentChange: ChangeEventHandler<HTMLTextAreaElement>;
  onMoveSelectedNoteGroup: (groupId: string | null) => void;
  onRetrySave: () => void;
  onOpenConflictDialog: () => void;
  onCopy: () => void;
  onShowSearchContext?: () => void;
  onHideSearchContext?: () => void;
  onDialogPrimaryAction: () => void;
  onDialogDiscardAction: () => void;
  onDialogCancelAction: () => void;
  onRetryLoadNotes?: () => void;
  shareInfo: {
    share_token: string | null;
    is_active: boolean;
    expires_at: string | null;
    access_count: number;
    share_url: string | null;
  } | null;
  shareLoading: boolean;
  shareError: string | null;
  onShareToggle: () => void;
  zenMode: boolean;
  autoFocusMode?: boolean;
  /** 자동 집중 해제 (Esc) */
  onExitAutoFocus?: () => void;
  autoFocusEnabled?: boolean;
  onAutoFocusEnabledChange?: (enabled: boolean) => void;
  onToggleZenMode: () => void;
  titleInputFocusKey?: number;
  textareaRef?: React.Ref<HTMLTextAreaElement>;
  onApplyMarkdownFormat?: (formatType: MarkdownFormatType) => void;
  editorMode?: "edit" | "preview";
  onEditorModeChange?: (mode: "edit" | "preview") => void;
  onToggleMarkdownTask?: (taskIndex: number) => void;
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  accounts?: AccountSummary[];
  accountSwitchBusy?: boolean;
  startupNoteId?: string | null;
  onToggleStartupNote?: (noteId: string) => void;
  onOpenPinnedNote?: () => void;
  defaultPreviewEnabled?: boolean;
  onDefaultPreviewEnabledChange?: (enabled: boolean) => void;
  onSwitchAccount?: (userId: string) => void;
  onRequestAddAccount?: () => void;
  onLogoutAll?: () => void;
  isRefreshing?: boolean;
  onRefresh?: () => void;
};

export function NotesPageLayout({
  styles,
  isMobile,
  mobilePanel,
  setMobilePanel,
  showGroupsPanel,
  showNotesPanel,
  showEditorPanel,
  username,
  groups,
  selectedGroupId,
  isTrashView,
  currentGroupLabel,
  defaultGroupId,
  defaultGroupName,
  groupListStatusLabel,
  noteListStatusLabel,
  notes,
  totalNotesCount,
  notesLoadState,
  selectedNote,
  searchQuery,
  selectedNoteGroupValue,
  title,
  content,
  saveLabel,
  saveStatus,
  selectedNoteDeletedAtLabel,
  charCount,
  countStatus,
  newGroupName,
  groupReorderBusy,
  noteReorderBusy,
  dialogMode,
  dialogTitle,
  dialogDescription,
  primaryDialogLabel,
  isConflictDialog,
  conflictNote,
  hasPendingAction,
  perfDebugEnabled,
  perfSamples,
  searchContextVisible = true,
  showAdminConsoleButton = false,
  passwordChangeRequired = false,
  onLogout,
  onOpenGuide,
  onOpenApiTokens,
  onOpenAccountSecurity,
  onOpenAdminConsole,
  onSelectGroup,
  onRenameGroup,
  onDeleteGroup,
  onReorderGroups,
  onCreateGroup,
  onNewGroupNameChange,
  onCreateNote,
  onSearchQueryChange,
  onClearSearch,
  onSelectNote,
  onDeleteNote,
  onRestoreNote,
  onPermanentDeleteNote,
  onMoveNoteGroup,
  onReorderNotes,
  onTitleChange,
  onContentChange,
  onMoveSelectedNoteGroup,
  onRetrySave,
  onOpenConflictDialog,
  onCopy,
  onShowSearchContext,
  onHideSearchContext,
  onDialogPrimaryAction,
  onDialogDiscardAction,
  onDialogCancelAction,
  onRetryLoadNotes,
  shareInfo,
  shareLoading,
  shareError,
  onShareToggle,
  zenMode,
  autoFocusMode = false,
  onExitAutoFocus,
  autoFocusEnabled = true,
  onAutoFocusEnabledChange,
  onToggleZenMode,
  titleInputFocusKey = 0,
  textareaRef,
  onApplyMarkdownFormat,
  editorMode = "edit",
  onEditorModeChange,
  onToggleMarkdownTask,
  isSidebarCollapsed = false,
  onToggleSidebar,
  accounts = [],
  accountSwitchBusy = false,
  startupNoteId = null,
  onToggleStartupNote,
  onOpenPinnedNote,
  defaultPreviewEnabled = true,
  onDefaultPreviewEnabledChange,
  onSwitchAccount,
  onRequestAddAccount,
  onLogoutAll,
  isRefreshing = false,
  onRefresh,
}: Props) {
  const [contentMatchIndex, setContentMatchIndex] = useState(0);
  const [confirmingEditorPermanentDelete, setConfirmingEditorPermanentDelete] = useState(false);
  const [autoFocusNavigationOpen, setAutoFocusNavigationOpen] = useState(false);
  const [groupManagerOpen, setGroupManagerOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountDetailsRef = useRef<HTMLDetailsElement | null>(null);
  useBackHandler(confirmingEditorPermanentDelete, () => setConfirmingEditorPermanentDelete(false));

  useEffect(() => {
    if (!accountMenuOpen) return;
    function handlePointerDown(event: PointerEvent) {
      if (
        accountDetailsRef.current &&
        !accountDetailsRef.current.contains(event.target as Node)
      ) {
        accountDetailsRef.current.open = false;
        setAccountMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [accountMenuOpen]);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const previewTouchStartRef = useRef<TouchPoint | null>(null);
  const adjacentNotes = getAdjacentNotes(notes, selectedNote?.id ?? null);
  const isSelectedNoteReadOnly = selectedNote?.deleted_at != null;
  const isEditorSearchActive = Boolean(selectedNote && searchQuery.trim());
  const titleMatch = isEditorSearchActive ? findMatchRange(title, searchQuery) : null;
  const contentPreviews = isEditorSearchActive ? buildSearchPreviews(content, searchQuery) : [];
  const activeContentMatchIndex = contentPreviews.length > 0
    ? Math.min(contentMatchIndex, contentPreviews.length - 1)
    : 0;
  const contentPreview = contentPreviews[activeContentMatchIndex] ?? null;
  const titleMatchCount = isEditorSearchActive ? countMatchRanges(title, searchQuery) : 0;
  const contentMatchCount = isEditorSearchActive ? countMatchRanges(content, searchQuery) : 0;
  const totalMatchCount = titleMatchCount + contentMatchCount;
  const showSearchContextPanel = searchContextVisible && totalMatchCount > 0;
  const hasHiddenSearchContext = !searchContextVisible && totalMatchCount > 0;
  const isHtmlPreview = editorMode === "preview" && isHtmlDocumentContent(content);
  const editorDialogRef = useModalFocus<HTMLDivElement>({
    active: Boolean(dialogMode),
    onEscape: onDialogCancelAction,
  });

  useEffect(() => {
    if (!autoFocusMode) setAutoFocusNavigationOpen(false);
  }, [autoFocusMode]);

  useEffect(() => {
    if (editorMode === "preview" && previewContainerRef.current) {
      previewContainerRef.current.scrollTop = 0;
    }
  }, [editorMode, selectedNote?.id]);

  useEffect(() => {
    setContentMatchIndex(0);
    setConfirmingEditorPermanentDelete(false);
  }, [content, searchQuery, selectedNote?.id]);

  useEffect(() => {
    if (titleInputFocusKey > 0 && titleInputRef.current && !isSelectedNoteReadOnly) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [titleInputFocusKey, isSelectedNoteReadOnly]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isMod = event.ctrlKey || event.metaKey;
      if (isMod && event.key === "\\") {
        if (selectedNote) {
          event.preventDefault();
          onToggleZenMode();
        }
        return;
      }

      if (isMod && (event.key === "[" || event.key === "b" || event.key === "B")) {
        if (!isMobile && autoFocusMode) {
          event.preventDefault();
          setAutoFocusNavigationOpen((open) => !open);
        } else if (!isMobile && onToggleSidebar) {
          event.preventDefault();
          onToggleSidebar();
        }
      }
      if (event.key === "Escape") {
        if (autoFocusNavigationOpen) {
          setAutoFocusNavigationOpen(false);
        } else if (!isMobile && autoFocusMode && !dialogMode && !event.defaultPrevented) {
          onExitAutoFocus?.();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedNote, onToggleZenMode, isMobile, onToggleSidebar, autoFocusMode, autoFocusNavigationOpen, dialogMode, onExitAutoFocus]);

  function goToPreviousContentMatch() {
    setContentMatchIndex(Math.max(0, activeContentMatchIndex - 1));
  }

  function goToNextContentMatch() {
    setContentMatchIndex(Math.min(contentPreviews.length - 1, activeContentMatchIndex + 1));
  }

  const groupControls = (
    <>
      {passwordChangeRequired && (
        <div style={styles.userInfoAlertBanner}>
          <p style={styles.userInfoAlert}>
            임시 비밀번호로 로그인했습니다. 계속 사용하려면 새 비밀번호를 설정하세요.
          </p>
          <button
            type="button"
            style={{ ...styles.accountBtn, ...styles.accountBtnAlert }}
            onClick={onOpenAccountSecurity}
          >
            새 비밀번호 설정
          </button>
        </div>
      )}

      <div style={styles.groupSectionHeader}>
        <span style={styles.reorderHint}>{groupListStatusLabel}</span>
      </div>

      <div style={styles.groupSection}>
        <div
          style={{
            ...styles.groupRow,
            ...(selectedGroupId === null ? styles.activeGroup : {}),
          }}
        >
          <button
            type="button"
            style={styles.groupSelectButton}
            onClick={() => onSelectGroup(null)}
            aria-pressed={selectedGroupId === null}
          >
            전체 노트
          </button>
        </div>
        <div
          style={{
            ...styles.groupRow,
            ...(isTrashView ? styles.activeGroup : {}),
          }}
        >
          <button
            type="button"
            style={{
              ...styles.groupSelectButton,
              ...(styles.trashGroupButton ?? {}),
            }}
            onClick={() => onSelectGroup(TRASH_NOTES_SCOPE_KEY)}
            aria-pressed={isTrashView}
          >
            휴지통
          </button>
        </div>
        <SortableGroupList
          groups={groups}
          selectedGroupId={selectedGroupId}
          defaultGroupName={defaultGroupName}
          isMobile={isMobile}
          disabled={groupReorderBusy}
          onSelectGroup={onSelectGroup}
          onRenameGroup={onRenameGroup}
          onDeleteGroup={onDeleteGroup}
          onReorder={onReorderGroups}
        />
      </div>

      <form onSubmit={onCreateGroup} style={styles.newGroupForm}>
        <input
          style={{ ...styles.groupInput, ...(isMobile ? styles.groupInputMobile : {}) }}
          placeholder="새 그룹 이름..."
          value={newGroupName}
          onChange={onNewGroupNameChange}
          aria-label="새 그룹 이름"
        />
        <button style={styles.addBtn} type="submit" aria-label="그룹 추가">+</button>
      </form>

    </>
  );
  const closeAccountMenu = () => {
    if (accountDetailsRef.current) {
      accountDetailsRef.current.open = false;
      setAccountMenuOpen(false);
    }
  };
  const accountControls = (
    <div
      style={
        !isMobile
          ? {
            display: "flex",
            flexDirection: "column",
            alignItems: "stretch",
            gap: "6px",
            padding: "8px 0 0",
            minWidth: 0,
            width: "100%",
          }
          : styles.sidebarFooter
      }
    >
      {onSwitchAccount && onRequestAddAccount ? (
        <AccountSwitcherSection
          username={username}
          accounts={accounts}
          busy={accountSwitchBusy}
          onSwitchAccount={(userId) => {
            closeAccountMenu();
            onSwitchAccount(userId);
          }}
          onRequestAddAccount={() => {
            closeAccountMenu();
            onRequestAddAccount();
          }}
          onLogoutAll={onLogoutAll ? () => {
            closeAccountMenu();
            onLogoutAll();
          } : undefined}
        />
      ) : (
        <div style={styles.userIdentity}>
          <strong style={styles.userInfoName} title={`@${username}`}>@{username}</strong>
        </div>
      )}
      {!isMobile ? (
        <div className="slim-sidebar__account-controls">
          {onAutoFocusEnabledChange && (
            <label
              className="slim-sidebar__pref-row"
              title="본문 입력 시 자동으로 집중 화면으로 전환"
            >
              <input
                type="checkbox"
                checked={autoFocusEnabled}
                onChange={(event) => onAutoFocusEnabledChange(event.target.checked)}
              />
              <span>자동 집중</span>
            </label>
          )}
          {onDefaultPreviewEnabledChange && (
            <label
              className="slim-sidebar__pref-row"
              title="노트를 열 때 미리보기 모드로 먼저 표시"
            >
              <input
                type="checkbox"
                checked={defaultPreviewEnabled}
                onChange={(event) => onDefaultPreviewEnabledChange(event.target.checked)}
              />
              <span>기본 미리보기</span>
            </label>
          )}
          <div className="slim-sidebar__action-grid">
            {onOpenGuide && (
              <button
                type="button"
                className="slim-sidebar__action-btn"
                onClick={() => {
                  closeAccountMenu();
                  onOpenGuide();
                }}
                aria-label="사용 가이드"
                title="사용 가이드"
              >
                가이드
              </button>
            )}
            {onOpenApiTokens && (
              <button
                type="button"
                className="slim-sidebar__action-btn"
                onClick={() => {
                  closeAccountMenu();
                  onOpenApiTokens();
                }}
                aria-label="API 토큰 관리"
                title="API 토큰 관리"
              >
                API
              </button>
            )}
            <button
              type="button"
              className={`slim-sidebar__action-btn${passwordChangeRequired ? " slim-sidebar__action-btn--alert" : ""}`}
              onClick={() => {
                closeAccountMenu();
                onOpenAccountSecurity();
              }}
              aria-label={passwordChangeRequired ? "보안 설정 필요" : "계정 보안"}
              title={passwordChangeRequired ? "보안 설정 필요" : "계정 보안"}
            >
              보안
            </button>
            {showAdminConsoleButton && onOpenAdminConsole && (
              <button
                type="button"
                className="slim-sidebar__action-btn slim-sidebar__action-btn--admin"
                onClick={() => {
                  closeAccountMenu();
                  onOpenAdminConsole();
                }}
                aria-label="운영 패널 열기"
                title="운영 패널 열기"
              >
                운영
              </button>
            )}
          </div>
          <div className="slim-sidebar__logout-row">
            <button
              type="button"
              className="slim-sidebar__logout-btn"
              onClick={() => {
                closeAccountMenu();
                onLogout();
              }}
              title="로그아웃"
              aria-label="로그아웃"
            >
              로그아웃
            </button>
          </div>
        </div>
      ) : (
        <>
          {onDefaultPreviewEnabledChange && (
            <label
              className="slim-sidebar__pref-row"
              title="노트를 열 때 미리보기 모드로 먼저 표시"
            >
              <input
                type="checkbox"
                checked={defaultPreviewEnabled}
                onChange={(event) => onDefaultPreviewEnabledChange(event.target.checked)}
              />
              <span>기본 미리보기</span>
            </label>
          )}
          <div style={styles.sidebarFooterActions}>
          {onOpenGuide && (
            <button
              type="button"
              style={styles.mobileHeaderIconButton}
              onClick={onOpenGuide}
              aria-label="사용 가이드"
              title="사용 가이드"
            >
              <GuideIcon />
            </button>
          )}
          {onOpenApiTokens && (
            <button
              type="button"
              style={styles.mobileHeaderIconButton}
              onClick={onOpenApiTokens}
              aria-label="API 토큰 관리"
              title="API 토큰 관리"
            >
              <ApiKeyIcon />
            </button>
          )}
          <button
            type="button"
            style={{
              ...styles.accountIconButton,
              ...(passwordChangeRequired ? styles.accountBtnAlert : {}),
            }}
            onClick={onOpenAccountSecurity}
            aria-label={passwordChangeRequired ? "보안 설정 필요" : "계정 보안"}
            title={passwordChangeRequired ? "보안 설정 필요" : "계정 보안"}
          >
            <SecurityIcon alert={passwordChangeRequired} />
          </button>
          {showAdminConsoleButton && onOpenAdminConsole && (
            <button
              type="button"
              style={styles.mobileHeaderIconButton}
              onClick={onOpenAdminConsole}
              aria-label="운영 패널 열기"
              title="운영 패널 열기"
            >
              <AdminIcon />
            </button>
          )}
          <span style={styles.footerDivider} aria-hidden="true" />
          <button
            type="button"
            style={styles.mobileLogoutIconButton}
            onClick={() => onLogout()}
            title="로그아웃"
            aria-label="로그아웃"
          >
            <LogoutIcon />
          </button>
        </div>
        </>
      )}
    </div>
  );

  return (
    <div
      style={{
        ...styles.layout,
        ...(isMobile ? styles.layoutMobile : {}),
        flexDirection: isMobile ? "column" : "row",
      }}
    >
      {isMobile && showGroupsPanel && (
        <aside
          style={{
            ...styles.sidebar,
            flex: isMobile ? 1 : undefined,
            minHeight: 0,
            width: isMobile ? "100%" : styles.sidebar.width,
            borderRight: isMobile ? "none" : styles.sidebar.borderRight,
            borderBottom: isMobile ? "1px solid var(--color-border)" : "none",
          }}
        >
          <div style={styles.sidebarHeader}>
            <div style={styles.sidebarHeaderRow}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                {!isMobile && onToggleSidebar && (
                  <button
                    type="button"
                    style={styles.panelHeaderIconButton}
                    onClick={onToggleSidebar}
                    aria-label="사이드바 접기 (Ctrl + [)"
                    title="사이드바 접기 (Ctrl + [)"
                  >
                    <SidebarCollapseIcon />
                  </button>
                )}
                <span style={styles.panelHeading}>노트 그룹</span>
              </div>
              <ThemeToggle compact />
            </div>
          </div>

          {groupControls}

          {accountControls}
        </aside>
      )}

      {autoFocusMode && !isMobile && (
        <button
          type="button"
          className="auto-focus-edge-trigger"
          onMouseEnter={() => setAutoFocusNavigationOpen(true)}
          onFocus={() => setAutoFocusNavigationOpen(true)}
          aria-label="노트 탐색 열기 (Ctrl + [)"
          title="노트 탐색 열기"
        />
      )}

      {(showNotesPanel || (autoFocusMode && autoFocusNavigationOpen)) && (
        <div
          className={!isMobile
            ? `slim-sidebar${autoFocusMode ? " auto-focus-navigation" : ""}`
            : undefined}
          role="navigation"
          aria-label="노트 탐색"
          onMouseLeave={autoFocusMode ? () => setAutoFocusNavigationOpen(false) : undefined}
          style={{
            ...styles.noteList,
            flex: isMobile ? 1 : undefined,
            minHeight: 0,
            width: isMobile ? "100%" : "288px",
            borderRight: isMobile ? "none" : styles.noteList.borderRight,
            borderBottom: isMobile ? "1px solid var(--color-border)" : "none",
          }}
        >
          {!isMobile && (
            <div className="slim-sidebar__top">
              <select
                className="slim-sidebar__group-select"
                aria-label="탐색할 그룹 선택"
                value={selectedGroupId ?? ""}
                onChange={(event) => onSelectGroup(event.target.value || null)}
              >
                <option value="">전체 노트</option>
                <option value={TRASH_NOTES_SCOPE_KEY}>휴지통</option>
                {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
              {onToggleSidebar && (
                <button type="button" style={styles.panelHeaderIconButton}
                  onClick={onToggleSidebar} aria-label="사이드바 접기 (Ctrl + [)" title="사이드바 접기 (Ctrl + [)">
                  <SidebarCollapseIcon />
                </button>
              )}
            </div>
          )}
          {!isMobile && (
            <details
              className="slim-sidebar__groups"
              open={groupManagerOpen}
              onToggle={(event) => setGroupManagerOpen(event.currentTarget.open)}
            >
              <summary>그룹 관리</summary>
              <div className="slim-sidebar__group-controls">{groupControls}</div>
            </details>
          )}
          <div style={{ ...styles.noteListHeader, ...(!isMobile ? { padding: "6px 12px", gap: "8px" } : {}) }}>
            <div style={styles.noteListMeta}>
              <span style={styles.panelHeading}>
                {isMobile ? currentGroupLabel : "노트"} ({notes.length}{notes.length !== totalNotesCount ? ` / ${totalNotesCount}` : ""})
              </span>
              <span style={styles.reorderHint}>{noteListStatusLabel}</span>
            </div>
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
              {startupNoteId && onOpenPinnedNote && (
                <button
                  type="button"
                  style={{
                    ...(isMobile ? styles.mobileHeaderIconButton : styles.panelHeaderIconButton),
                    ...(selectedNote?.id === startupNoteId ? styles.zenModeToggleBtnActive : {}),
                  }}
                  onClick={onOpenPinnedNote}
                  aria-label="고정 노트로 이동"
                  title="고정 노트로 바로 이동"
                >
                  <StartupPinIcon active />
                </button>
              )}
              {onRefresh && (
                <button
                  type="button"
                  style={isMobile ? styles.mobileHeaderIconButton : styles.panelHeaderIconButton}
                  onClick={onRefresh}
                  disabled={isRefreshing}
                  aria-label="노트 새로고침"
                  title="노트 새로고침"
                >
                  <RefreshIcon spinning={isRefreshing} />
                </button>
              )}
              {!isTrashView && (
                <button
                  type="button"
                  style={styles.noteListIconButton}
                  onClick={onCreateNote}
                  aria-label="새 노트 만들기"
                  title="새 노트 만들기"
                >
                  <NewNoteIcon />
                </button>
              )}
            </div>
          </div>
          {!isTrashView && (
            <div style={styles.noteSearchRow}>
              <input
                type="search"
                value={searchQuery}
                onChange={onSearchQueryChange}
                placeholder="노트 검색..."
                aria-label="노트 검색"
                style={{ ...styles.noteSearchInput, ...(isMobile ? styles.noteSearchInputMobile : {}) }}
              />
              {searchQuery.trim() && (
                <button
                  type="button"
                  style={isMobile ? styles.noteSearchClearIconButton : styles.noteSearchClearBtn}
                  onClick={onClearSearch}
                  aria-label="검색 지우기"
                  title="검색 지우기"
                >
                  {isMobile ? <CloseIcon /> : "지우기"}
                </button>
              )}
            </div>
          )}
          <div style={styles.noteListBody}>
            {notesLoadState === "loading" && notes.length === 0 && (
              <div style={styles.skeletonList} role="status" aria-live="polite">
                <span style={styles.visuallyHidden}>노트 목록을 불러오는 중입니다.</span>
                {[0, 1, 2, 3].map((index) => (
                  <div key={index} style={styles.skeletonItem} aria-hidden="true">
                    <div style={{ ...styles.skeletonLine, width: index % 2 === 0 ? "62%" : "48%" }} />
                    <div style={{ ...styles.skeletonLine, ...styles.skeletonLineSub }} />
                  </div>
                ))}
              </div>
            )}
            {notesLoadState === "error" && notes.length === 0 && (
              <div style={styles.empty} role="alert">
                <div>노트 목록을 불러오지 못했습니다.</div>
                {onRetryLoadNotes && (
                  <button
                    type="button"
                    style={styles.emptySecondaryBtn}
                    onClick={onRetryLoadNotes}
                  >
                    다시 시도
                  </button>
                )}
              </div>
            )}
            {!isTrashView && notesLoadState !== "loading" && notesLoadState !== "error" && notes.length === 0 && searchQuery.trim() && (
              <div style={styles.empty}>검색 결과가 없습니다.</div>
            )}
            {notesLoadState !== "loading" && notesLoadState !== "error" && notes.length === 0 && !searchQuery.trim() && (
              <div style={styles.empty}>
                <div>{isTrashView ? "휴지통이 비어 있습니다." : "노트가 없습니다."}</div>
                {!isTrashView && (
                  <button
                    type="button"
                    style={styles.emptyActionBtn}
                    onClick={onCreateNote}
                  >
                    + 첫 노트 만들기
                  </button>
                )}
              </div>
            )}
            {notes.length > 0 && (
              <SortableNoteList
                notes={notes}
                groups={groups}
                defaultGroupId={defaultGroupId}
                selectedNoteId={selectedNote?.id ?? null}
                startupNoteId={startupNoteId}
                isMobile={isMobile}
                searchQuery={searchQuery}
                disabled={isTrashView || noteReorderBusy || Boolean(searchQuery.trim())}
                mode={isTrashView ? "trash" : "active"}
                onSelectNote={(note) => {
                  if (autoFocusMode) setAutoFocusNavigationOpen(false);
                  onSelectNote(note);
                }}
                onDeleteNote={onDeleteNote}
                onRestoreNote={onRestoreNote}
                onPermanentDeleteNote={onPermanentDeleteNote}
                onMoveNoteGroup={onMoveNoteGroup}
                onToggleStartupNote={onToggleStartupNote}
                onReorder={onReorderNotes}
              />
            )}
          </div>
          {!isMobile && (
            <details
              ref={accountDetailsRef}
              className="slim-sidebar__account"
              onToggle={(event) => {
                setAccountMenuOpen(event.currentTarget.open);
              }}
              onBlur={(event) => {
                const container = event.currentTarget;
                if (
                  shouldCloseAccountMenuOnBlur(
                    (node) => container.contains(node),
                    event.relatedTarget as Node | null
                  )
                ) {
                  container.open = false;
                  setAccountMenuOpen(false);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.currentTarget.open = false;
                  setAccountMenuOpen(false);
                  event.currentTarget.querySelector("summary")?.focus();
                }
              }}>
              <summary>
                @{username}{accounts.length > 1 ? ` (${accounts.length})` : ""}
                <span>{passwordChangeRequired ? "보안 설정 필요 · " : ""}설정 ⌃</span>
              </summary>
              <div className="slim-sidebar__account-popover">
                <ThemeToggle />
                {accountControls}
              </div>
            </details>
          )}
        </div>
      )}

      {showEditorPanel && (
        <div
          style={{
            ...styles.editor,
            ...(isMobile ? styles.editorMobile : {}),
            ...(zenMode && !isMobile ? styles.editorZen : {}),
          }}
        >
          {selectedNote ? (
            <>
              <div style={{ ...styles.editorToolbar, ...(isMobile ? styles.editorToolbarMobile : {}) }}>
                <div style={{ ...styles.editorTitleRow, ...(isMobile ? styles.editorTitleRowMobile : {}) }}>
                  {isMobile && (
                    <button
                      type="button"
                      style={styles.mobileBackBtn}
                      onClick={() => {
                        if (zenMode) {
                          onToggleZenMode();
                        }
                        setMobilePanel("notes");
                      }}
                      aria-label="노트 목록으로 돌아가기"
                      title="노트 목록"
                    >
                      <ChevronLeftIcon />
                      <span>목록</span>
                    </button>
                  )}
                  {!isMobile && !zenMode && isSidebarCollapsed && onToggleSidebar && (
                    <button
                      type="button"
                      style={styles.panelRestoreBtn}
                      onClick={onToggleSidebar}
                      aria-label="사이드바 펼치기 (Ctrl + [)"
                      title="사이드바 펼치기 (Ctrl + [)"
                    >
                      <SidebarExpandIcon />
                    </button>
                  )}
                  <input
                    ref={titleInputRef}
                    style={{ ...styles.titleInput, ...(isMobile ? styles.titleInputMobile : {}) }}
                    placeholder="제목을 입력하세요..."
                    value={title}
                    onChange={onTitleChange}
                    maxLength={120}
                    aria-label="노트 제목"
                    readOnly={isSelectedNoteReadOnly}
                  />
                  {groups.length > 0 && !zenMode && (
                    <label style={{ ...styles.groupPicker, ...(isMobile ? styles.groupPickerMobile : {}) }}>
                      <span style={{ ...styles.groupPickerLabel, ...(isMobile ? styles.visuallyHidden : {}) }}>
                        그룹
                      </span>
                      <select
                        style={{ ...styles.groupPickerSelect, ...(isMobile ? styles.groupPickerSelectMobile : {}) }}
                        value={selectedNoteGroupValue}
                        onChange={(event) => onMoveSelectedNoteGroup(
                          defaultGroupId && event.target.value === defaultGroupId ? null : event.target.value
                        )}
                        aria-label="현재 노트 그룹 선택"
                        disabled={isSelectedNoteReadOnly}
                      >
                        {groups.map((group) => (
                          <option key={group.id} value={group.id}>
                            {group.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {isMobile && zenMode && (
                    <button
                      type="button"
                      style={{
                        ...styles.toolbarIconButton,
                        ...styles.zenModeToggleBtnActive,
                      }}
                      onClick={onToggleZenMode}
                      aria-pressed={zenMode}
                      aria-label="몰입 모드 해제"
                      title="몰입 모드 해제"
                    >
                      <ZenIcon active={zenMode} />
                    </button>
                  )}
                </div>
                {(!isMobile || !zenMode) && (
                <div style={{ ...styles.editorUtilityRow, ...(isMobile ? styles.editorUtilityRowMobile : {}) }}>
                  <div style={styles.editorStatusCluster} aria-live="polite">
                    <span
                      style={{
                        ...styles.statusBadge,
                        color:
                          isSelectedNoteReadOnly ? "var(--color-text-secondary)" :
                          saveStatus === "error" || saveStatus === "conflict" ? "var(--color-danger)" :
                          saveStatus === "dirty" || saveStatus === "saving"
                            ? "var(--color-text-secondary)"
                            : "var(--color-success)",
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          ...styles.statusDot,
                          background:
                            isSelectedNoteReadOnly ? "var(--color-text-muted)" :
                            saveStatus === "error" || saveStatus === "conflict" ? "var(--color-danger)" :
                            saveStatus === "dirty" || saveStatus === "saving"
                              ? "var(--color-feedback-warning)"
                              : "var(--color-success)",
                        }}
                      />
                      {saveLabel}
                    </span>
                    {!autoFocusMode && <CharacterCountIndicator count={charCount} state={countStatus} />}
                  </div>
                  <div style={{ ...styles.editorActionCluster, ...(isMobile ? styles.editorActionClusterMobile : {}) }}>
                    {!isSelectedNoteReadOnly && saveStatus === "error" && (
                      <button
                        type="button"
                        style={{
                          ...(isMobile ? styles.toolbarIconButton : styles.secondaryActionBtn),
                          ...styles.alertActionBtn,
                        }}
                        onClick={onRetrySave}
                        aria-label="저장 다시 시도"
                        title="저장 다시 시도"
                      >
                        {isMobile ? <RetryIcon /> : "다시 시도"}
                      </button>
                    )}
                    {!isSelectedNoteReadOnly && saveStatus === "conflict" && (
                      <button
                        type="button"
                        style={{
                          ...(isMobile ? styles.toolbarIconButton : styles.secondaryActionBtn),
                          ...styles.alertActionBtn,
                        }}
                        onClick={onOpenConflictDialog}
                        aria-label="저장 충돌 해결"
                        title="저장 충돌 해결"
                      >
                        {isMobile ? <ConflictIcon /> : "충돌 해결"}
                      </button>
                    )}
                    {!autoFocusMode && hasHiddenSearchContext && onShowSearchContext && (
                      <button
                        type="button"
                        style={isMobile ? styles.toolbarIconButton : styles.secondaryActionBtn}
                        onClick={onShowSearchContext}
                        aria-label="검색 정보 다시 보기"
                        title="검색 정보 다시 보기"
                      >
                        {isMobile ? <SearchInfoIcon /> : "검색 정보"}
                      </button>
                    )}
                    {!autoFocusMode && !isSelectedNoteReadOnly && onToggleStartupNote && (
                      <button
                        type="button"
                        style={{
                          ...(isMobile ? styles.toolbarIconButton : styles.secondaryActionBtn),
                          ...(startupNoteId === selectedNote.id ? styles.zenModeToggleBtnActive : {}),
                        }}
                        onClick={() => onToggleStartupNote(selectedNote.id)}
                        aria-pressed={startupNoteId === selectedNote.id}
                        aria-label={
                          startupNoteId === selectedNote.id
                            ? "고정 노트 해제"
                            : "고정 노트로 설정"
                        }
                        title={
                          startupNoteId === selectedNote.id
                            ? "목록 상단 핀 버튼으로 바로 이동할 수 있는 고정 노트 (클릭하여 해제)"
                            : "목록 상단 핀 버튼으로 바로 이동할 고정 노트로 설정"
                        }
                      >
                        <StartupPinIcon active={startupNoteId === selectedNote.id} />
                        {!isMobile && "고정 노트"}
                      </button>
                    )}
                    {!autoFocusMode && !isSelectedNoteReadOnly && (
                      <ShareStatusPanel
                        styles={styles}
                        shareInfo={shareInfo}
                        shareLoading={shareLoading}
                        shareError={shareError}
                        onShareToggle={onShareToggle}
                        size="popover"
                        compactTrigger={isMobile}
                      />
                    )}
                    {!autoFocusMode && <button
                      type="button"
                      style={{
                        ...(isMobile ? styles.toolbarIconButton : styles.secondaryActionBtn),
                        ...(zenMode ? styles.zenModeToggleBtnActive : {}),
                      }}
                      onClick={onToggleZenMode}
                      aria-pressed={zenMode}
                      aria-label="몰입 모드 토글 (Ctrl + \)"
                      title="몰입 모드 토글 (Ctrl + \)"
                    >
                      <ZenIcon active={zenMode} />
                      {!isMobile && (zenMode ? "몰입 해제" : "몰입 모드")}
                    </button>}
                    {!autoFocusMode && <EditorMoreMenu
                      compact={isMobile}
                      triggerStyle={isMobile ? styles.toolbarIconButton : styles.secondaryActionBtn}
                      onCopy={onCopy}
                      showSpellCheck={!isSelectedNoteReadOnly}
                      onDelete={isSelectedNoteReadOnly ? undefined : () => onDeleteNote(selectedNote.id)}
                    />}
                  </div>
                </div>
                )}
              </div>
              {!autoFocusMode && showSearchContextPanel && (
                <div
                  style={{
                    ...styles.searchContextPanel,
                    ...(isMobile ? styles.searchContextPanelMobile : {}),
                  }}
                  aria-live="polite"
                >
                  <div style={styles.searchContextHeader}>
                    <span style={styles.searchContextEyebrow}>검색 일치</span>
                    <div style={styles.searchContextHeaderActions}>
                      <span style={styles.searchContextBadge}>총 {totalMatchCount}개 일치</span>
                      {onHideSearchContext && (
                        <button
                          type="button"
                          style={isMobile ? styles.searchContextDismissIconButton : styles.searchContextDismissButton}
                          onClick={onHideSearchContext}
                          aria-label="검색 정보 숨기기"
                          title="검색 정보 숨기기"
                        >
                          {isMobile ? <CloseIcon /> : "숨기기"}
                        </button>
                      )}
                    </div>
                  </div>
                  {titleMatch && (
                    <div style={styles.searchContextRow}>
                      <div style={styles.searchContextRowHeader}>
                        <span style={styles.searchContextLabel}>제목</span>
                        <span style={styles.searchContextCount}>{titleMatchCount}개</span>
                      </div>
                      <div style={styles.searchContextValue}>
                        {renderEditorHighlightedText(title || "(제목 없음)", searchQuery, styles.searchContextHighlight)}
                      </div>
                    </div>
                  )}
                  {contentPreview && (
                    <div style={styles.searchContextRow}>
                      <div style={styles.searchContextRowHeader}>
                        <span style={styles.searchContextLabel}>본문</span>
                        {contentMatchCount > 1 ? (
                          <div style={styles.searchContextNavigator}>
                            <button
                              type="button"
                              style={{
                                ...styles.searchContextNavButton,
                                ...(activeContentMatchIndex === 0 ? styles.searchContextNavButtonDisabled : {}),
                              }}
                              onClick={goToPreviousContentMatch}
                              disabled={activeContentMatchIndex === 0}
                              aria-label="이전 본문 검색 일치 보기"
                              title="이전 일치"
                            >
                              <ChevronLeftIcon />
                            </button>
                            <span style={styles.searchContextCount} aria-live="polite">
                              {activeContentMatchIndex + 1} / {contentMatchCount}
                            </span>
                            <button
                              type="button"
                              style={{
                                ...styles.searchContextNavButton,
                                ...(activeContentMatchIndex >= contentPreviews.length - 1 ? styles.searchContextNavButtonDisabled : {}),
                              }}
                              onClick={goToNextContentMatch}
                              disabled={activeContentMatchIndex >= contentPreviews.length - 1}
                              aria-label="다음 본문 검색 일치 보기"
                              title="다음 일치"
                            >
                              <ChevronRightIcon />
                            </button>
                          </div>
                        ) : (
                          <span style={styles.searchContextCount}>{contentMatchCount}개</span>
                        )}
                      </div>
                      <div style={styles.searchContextValue}>
                        {contentPreview.hasLeadingEllipsis ? "..." : ""}
                        {renderEditorPreviewHighlight(contentPreview, styles.searchContextHighlight)}
                        {contentPreview.hasTrailingEllipsis ? "..." : ""}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {isSelectedNoteReadOnly && selectedNoteDeletedAtLabel && (
                <div
                  style={{
                    ...styles.readOnlyBanner,
                    ...(isMobile ? styles.readOnlyBannerMobile : {}),
                  }}
                >
                  <span>휴지통에 보관된 노트입니다. ({selectedNoteDeletedAtLabel} 삭제됨)</span>
                  <div style={styles.readOnlyBannerActions}>
                    <button
                      type="button"
                      style={styles.bannerRestoreBtn}
                      onClick={() => onRestoreNote(selectedNote.id)}
                    >
                      노트 복원
                    </button>
                    {confirmingEditorPermanentDelete ? (
                      <>
                        <button
                          type="button"
                          style={styles.bannerDangerConfirmBtn}
                          onClick={() => {
                            setConfirmingEditorPermanentDelete(false);
                            onPermanentDeleteNote(selectedNote.id);
                          }}
                        >
                          영구 삭제 확인
                        </button>
                        <button
                          type="button"
                          style={styles.bannerCancelBtn}
                          onClick={() => setConfirmingEditorPermanentDelete(false)}
                        >
                          취소
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        style={styles.bannerDangerBtn}
                        onClick={() => setConfirmingEditorPermanentDelete(true)}
                      >
                        영구 삭제
                      </button>
                    )}
                  </div>
                </div>
              )}
              {selectedNote && !zenMode && (onApplyMarkdownFormat || onEditorModeChange) && (
                <EditorMarkdownToolbar
                  onApplyFormat={onApplyMarkdownFormat ?? (() => {})}
                  isMobile={isMobile}
                  editorMode={editorMode}
                  onEditorModeChange={onEditorModeChange}
                  readOnly={isSelectedNoteReadOnly}
                  previewNav={
                    editorMode === "preview" && adjacentNotes.totalCount > 1 && adjacentNotes.currentIndex >= 0
                      ? {
                        currentIndex: adjacentNotes.currentIndex,
                        totalCount: adjacentNotes.totalCount,
                        hasPrev: Boolean(adjacentNotes.prevNote),
                        hasNext: Boolean(adjacentNotes.nextNote),
                        prevTitle: adjacentNotes.prevNote?.title,
                        nextTitle: adjacentNotes.nextNote?.title,
                        onPrev: () => {
                          if (adjacentNotes.prevNote) onSelectNote(adjacentNotes.prevNote);
                        },
                        onNext: () => {
                          if (adjacentNotes.nextNote) onSelectNote(adjacentNotes.nextNote);
                        },
                      }
                      : null
                  }
                  onRefresh={isMobile || isSidebarCollapsed ? onRefresh : undefined}
                  refreshing={isRefreshing}
                />
              )}
              {editorMode === "preview" ? (
                <div
                  ref={previewContainerRef}
                  className={
                    isHtmlPreview
                      ? "markdown-preview-container--html"
                      : "markdown-preview-container--full-width"
                  }
                  style={{
                    ...styles.markdownPreviewContainer,
                    ...(isMobile ? { ...styles.markdownPreviewContainerMobile, touchAction: "pan-y" } : {}),
                    ...(isHtmlPreview ? { display: "flex", flexDirection: "column", padding: 0 } : {}),
                  }}
                  onDoubleClick={
                    !isMobile && !isSelectedNoteReadOnly && onEditorModeChange
                      ? (event) => {
                        const target = event.target as HTMLElement | null;
                        if (target?.closest("a, button, input, label, summary, nav")) {
                          return;
                        }
                        onEditorModeChange("edit");
                      }
                      : undefined
                  }
                  onTouchStart={
                    isMobile && adjacentNotes.totalCount > 1
                      ? (event) => {
                        if (event.touches.length !== 1) {
                          previewTouchStartRef.current = null;
                          return;
                        }
                        if (isInsideHorizontallyScrollable(event.target, previewContainerRef.current)) {
                          previewTouchStartRef.current = null;
                          return;
                        }
                        const touch = event.touches[0];
                        previewTouchStartRef.current = { x: touch.clientX, y: touch.clientY };
                      }
                      : undefined
                  }
                  onTouchEnd={
                    isMobile && adjacentNotes.totalCount > 1
                      ? (event) => {
                        const start = previewTouchStartRef.current;
                        previewTouchStartRef.current = null;
                        if (!start || event.changedTouches.length !== 1) return;
                        const touch = event.changedTouches[0];
                        const direction = resolvePreviewSwipeDirection(start, {
                          x: touch.clientX,
                          y: touch.clientY,
                        });
                        if (direction === "next" && adjacentNotes.nextNote) {
                          onSelectNote(adjacentNotes.nextNote);
                        } else if (direction === "prev" && adjacentNotes.prevNote) {
                          onSelectNote(adjacentNotes.prevNote);
                        }
                      }
                      : undefined
                  }
                  onTouchCancel={
                    isMobile && adjacentNotes.totalCount > 1
                      ? () => {
                        previewTouchStartRef.current = null;
                      }
                      : undefined
                  }
                >
                  <MarkdownPreview
                    content={content}
                    interactive={!isSelectedNoteReadOnly}
                    onToggleTask={onToggleMarkdownTask}
                    emptyText="아직 작성된 내용이 없습니다."
                  />
                  <PreviewChapterNav
                    currentIndex={adjacentNotes.currentIndex}
                    totalCount={adjacentNotes.totalCount}
                    prevNote={adjacentNotes.prevNote}
                    nextNote={adjacentNotes.nextNote}
                    onSelectNote={onSelectNote}
                  />
                </div>
              ) : (
                <textarea
                  ref={textareaRef}
                  style={{ ...styles.textarea, ...(isMobile ? styles.textareaMobile : {}) }}
                  placeholder="본문을 입력하세요..."
                  value={content}
                  onChange={onContentChange}
                  onKeyDown={(e) => {
                    if (isSelectedNoteReadOnly || !onApplyMarkdownFormat) return;
                    if (e.ctrlKey || e.metaKey) {
                      if (e.key === "b" || e.key === "B") {
                        e.preventDefault();
                        onApplyMarkdownFormat("bold");
                      } else if (e.key === "i" || e.key === "I") {
                        e.preventDefault();
                        onApplyMarkdownFormat("italic");
                      }
                    }
                  }}
                  maxLength={20000}
                  aria-label="노트 본문"
                  readOnly={isSelectedNoteReadOnly}
                />
              )}
            </>
          ) : (
            <div style={styles.noNote}>
              <div style={styles.noNoteInner}>
                {!isMobile && !zenMode && isSidebarCollapsed && onToggleSidebar && (
                  <div style={styles.noNoteRestoreRow}>
                    <button
                      type="button"
                      style={styles.panelRestoreBtn}
                      onClick={onToggleSidebar}
                      aria-label="사이드바 펼치기 (Ctrl + [)"
                      title="사이드바 펼치기 (Ctrl + [)"
                    >
                      <SidebarExpandIcon />
                      <span>사이드바 열기</span>
                    </button>
                  </div>
                )}
                <strong style={styles.noNoteTitle}>
                  {isTrashView ? "선택된 휴지통 노트가 없습니다" : "작성할 노트를 선택해 보세요"}
                </strong>
                <p style={styles.noNoteBody}>
                  {isTrashView
                    ? "왼쪽 목록에서 휴지통에 보관된 노트를 선택해 내용을 확인하거나 복원할 수 있습니다."
                    : "목록에서 기존 노트를 열거나 지금 바로 새 노트를 만들어 기록을 시작하세요."}
                </p>
                {!isTrashView && (
                  <button
                    type="button"
                    style={styles.emptyActionBtn}
                    onClick={onCreateNote}
                  >
                    + 새 노트 만들기
                  </button>
                )}
                {!isMobile && !isTrashView && (
                  <div style={styles.noNoteShortcuts} aria-label="에디터 단축키 안내">
                    <span style={styles.noNoteShortcutItem}>
                      <kbd style={styles.kbdKey}>Alt+P</kbd> 미리보기
                    </span>
                    <span style={styles.noNoteShortcutItem}>
                      <kbd style={styles.kbdKey}>Ctrl+\</kbd> 몰입 모드
                    </span>
                    <span style={styles.noNoteShortcutItem}>
                      <kbd style={styles.kbdKey}>Ctrl+[</kbd> 사이드바
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {isMobile && !zenMode && (
        <nav style={styles.mobileTabs} aria-label="모바일 패널 전환">
          <button
            type="button"
            style={{
              ...styles.mobileTabButton,
              ...(mobilePanel === "groups" ? styles.mobileTabButtonActive : {}),
            }}
            onClick={() => setMobilePanel("groups")}
            aria-pressed={mobilePanel === "groups"}
            aria-label="그룹 패널"
            title="그룹"
          >
            <GroupsIcon />
            <span>그룹</span>
          </button>
          <button
            type="button"
            style={{
              ...styles.mobileTabButton,
              ...(mobilePanel === "notes" ? styles.mobileTabButtonActive : {}),
            }}
            onClick={() => setMobilePanel("notes")}
            aria-pressed={mobilePanel === "notes"}
            aria-label="노트 목록 패널"
            title="노트"
          >
            <NotesIcon />
            <span>노트</span>
          </button>
          <button
            type="button"
            style={{
              ...styles.mobileTabButton,
              ...(mobilePanel === "editor" ? styles.mobileTabButtonActive : {}),
            }}
            onClick={() => {
              if (selectedNote) setMobilePanel("editor");
            }}
            aria-pressed={mobilePanel === "editor"}
            disabled={!selectedNote}
            aria-label="편집 패널"
            title="편집"
          >
            <EditIcon />
            <span>편집</span>
          </button>
        </nav>
      )}

      {dialogMode && (
        <div style={styles.modalOverlay}>
          <div
            ref={editorDialogRef}
            style={styles.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby="editor-dialog-title"
            aria-describedby="editor-dialog-description"
            tabIndex={-1}
          >
            <h2 id="editor-dialog-title" style={styles.modalTitle}>{dialogTitle}</h2>
            <p id="editor-dialog-description" style={styles.modalDescription}>{dialogDescription}</p>
            {isConflictDialog && conflictNote && (
              <div style={styles.conflictGrid}>
                <section style={styles.conflictPanel}>
                  <strong style={styles.conflictPanelTitle}>현재 편집 내용</strong>
                  <div style={styles.conflictPanelBody}>
                    {content || "(빈 본문)"}
                  </div>
                </section>
                <section style={styles.conflictPanel}>
                  <strong style={styles.conflictPanelTitle}>서버 최신 내용</strong>
                  <div style={styles.conflictPanelMeta}>
                    마지막 저장: {new Date(conflictNote.updated_at).toLocaleString("ko-KR")}
                  </div>
                  <div style={styles.conflictPanelBody}>
                    {conflictNote.content || "(빈 본문)"}
                  </div>
                </section>
              </div>
            )}
            <div
              style={{
                ...styles.modalActions,
                ...(isMobile ? styles.modalActionsMobile : {}),
              }}
            >
              <button
                type="button"
                style={styles.modalPrimaryButton}
                onClick={onDialogPrimaryAction}
                data-autofocus
              >
                {primaryDialogLabel}
              </button>
              {hasPendingAction && (
                <button
                  type="button"
                  style={styles.modalSecondaryButton}
                  onClick={onDialogDiscardAction}
                >
                  저장하지 않고 진행
                </button>
              )}
              <button
                type="button"
                style={styles.modalGhostButton}
                onClick={onDialogCancelAction}
              >
                취소
              </button>
            </div>
          </div>
        </div>
      )}

      {perfDebugEnabled && perfSamples.length > 0 && (
        <PerformanceDebugPanel samples={perfSamples} />
      )}
    </div>
  );
}

function renderEditorHighlightedText(
  text: string,
  query: string,
  highlightStyle: CSSProperties
) {
  const segments = splitHighlightSegments(text, query);
  return segments.map((segment, index) => (
    <span
      key={`${segment.highlighted ? "hit" : "plain"}-${index}-${segment.text}`}
      style={segment.highlighted ? highlightStyle : undefined}
    >
      {segment.text}
    </span>
  ));
}

function renderEditorPreviewHighlight(
  preview: {
    text: string;
    matchStart: number;
    matchEnd: number;
  },
  highlightStyle: CSSProperties
): ReactNode {
  return (
    <>
      {preview.text.slice(0, preview.matchStart)}
      <span style={highlightStyle}>
        {preview.text.slice(preview.matchStart, preview.matchEnd)}
      </span>
      {preview.text.slice(preview.matchEnd)}
    </>
  );
}

function GroupsIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h16" />
    </svg>
  );
}

function NotesIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 2h8l4 4v16H4V2h4Z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8" />
      <path d="M8 17h6" />
    </svg>
  );
}

function EditIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function RetryIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function ConflictIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
      <path d="m10.29 3.86-8.2 14.2A2 2 0 0 0 3.82 21h16.36a2 2 0 0 0 1.73-2.94l-8.2-14.2a2 2 0 0 0-3.42 0Z" />
    </svg>
  );
}

function ChevronLeftIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function AdminIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3l7 4v5c0 5-3.5 8-7 9-3.5-1-7-4-7-9V7l7-4Z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10 17l5-5-5-5" />
      <path d="M15 12H3" />
      <path d="M21 19V5" />
    </svg>
  );
}

function GuideIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function SecurityIcon({ alert }: { alert: boolean }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3l7 4v5c0 5-3.5 8-7 9-3.5-1-7-4-7-9V7l7-4Z" />
      {alert ? (
        <>
          <path d="M12 8v5" />
          <path d="M12 17h.01" />
        </>
      ) : (
        <path d="M9 12l2 2 4-4" />
      )}
    </svg>
  );
}

function ApiKeyIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="7.5" cy="15.5" r="4.5" />
      <path d="m21 2-9.6 9.6" />
      <path d="m15.5 7.5 3 3L22 7l-3-3" />
    </svg>
  );
}

function NewNoteIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <path d="M14 2v6h6" />
      <path d="M12 12v6" />
      <path d="M9 15h6" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M18 6L6 18" />
      <path d="M6 6l12 12" />
    </svg>
  );
}

function SearchInfoIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10.5 18a7.5 7.5 0 1 1 5.3-12.8 7.5 7.5 0 0 1-5.3 12.8Z" />
      <path d="M16 16l5 5" />
      <path d="M10.5 8v.01" />
      <path d="M10.5 11v4" />
    </svg>
  );
}

function StartupPinIcon({ active }: { active: boolean }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill={active ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6a1 1 0 0 1 1-1h1V3H7v2h1a1 1 0 0 1 1 1z" />
    </svg>
  );
}

function ZenIcon({ active }: { active: boolean }) {
  if (active) {
    return (
      <svg
        aria-hidden="true"
        focusable="false"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="3" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function SidebarCollapseIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M9 3v18" />
      <path d="m14 9-3 3 3 3" />
    </svg>
  );
}

function SidebarExpandIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M9 3v18" />
      <path d="m13 15 3-3-3-3" />
    </svg>
  );
}

function RefreshIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg
      className={spinning ? "note-refresh-icon--spinning" : undefined}
      aria-hidden="true"
      focusable="false"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  );
}

