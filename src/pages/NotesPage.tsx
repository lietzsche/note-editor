import { useDeferredValue, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  api,
  ApiError,
  type AccountSummary,
  type AdminPasswordResetAuditEntry,
  type AdminPasswordResetResult,
  type AdminUser,
  type AuthSession,
  type Note,
} from "../lib/api";
import { AccountSecurityPanel } from "../components/AccountSecurityPanel";
import { AddAccountModal } from "../components/AccountSwitcher";
import { AdminConsolePanel } from "../components/AdminConsolePanel";
import { ApiTokenPanel } from "../components/ApiTokenPanel";
import { NotesPageLayout } from "../components/NotesPageLayout";
import { ToastViewport } from "../components/ToastViewport";
import { showToast, toastStore } from "../lib/toastStore";
import { backHandlerStack, installBackGuard } from "../lib/backNavigation";
import { useBackHandler } from "../lib/useBackHandler";
import {
  DEFAULT_PREVIEW_MODE_STORAGE_KEY,
  readStorageBoolean,
  writeStorageBoolean,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
} from "../lib/panelCollapseState";
import { countGraphemes } from "../lib/editorProductivity";
import { toggleMarkdownTaskAtIndex } from "../lib/markdownTaskToggle";
import {
  AUTO_FOCUS_ENABLED_STORAGE_KEY,
  recordAutoFocusInput,
  recordPointerMovement,
  type PointerMovementState,
  shouldScheduleAutoFocus,
  toggleManualFocusMode,
  type FocusMode,
  type AutoFocusInputBurst,
} from "../lib/autoFocusMode";
import {
  getClearedNoteEditorState,
  getOpenedNoteEditorState,
  type CopyStatus,
  type CountStatus,
} from "../lib/noteEditorSession";
import {
  canLeaveNotesPage,
  getNextMobilePanelAfterNoteSelection,
  getNextMobilePanelAfterGroupSelection,
  getTransitionDialogMode,
  hasBlockingEdits as hasBlockingEditsForNote,
  shouldClearSelectedNoteOnGroupSelection,
  shouldClearSelectedNoteWhenMissingFromGroup,
  shouldOpenTransitionForGroupSelection,
  shouldOpenTransitionForNoteSelection,
  shouldRevealMobileEditorForNoteSelection,
  shouldRevealMobileNotesPanelForGroupSelection,
  type PendingAction,
} from "../lib/notesPageTransitions";
import {
  readLastWorkspaceState,
  writeLastWorkspaceState,
  type LastWorkspaceState,
} from "../lib/lastWorkspaceState";
import { TRASH_NOTES_SCOPE_KEY } from "../lib/noteCache";
import { getNoteGroupSelectValue } from "../lib/noteGroupSelect";
import {
  getAdjacentNotes,
  getPreviewKeyboardDirection,
} from "../lib/notePreviewNavigation";
import {
  appendPerfSample,
  buildPerfConsoleLine,
  type PerfSample,
} from "../lib/performanceDebug";
import {
  deriveNotesPageState,
  type MobilePanel,
  type SaveStatus,
} from "./notesPageDerivations";
import { styles } from "./notesPageStyles";
import { useNoteActions } from "./useNoteActions";
import { useNotesData } from "./useNotesData";
import { useNotePersistence } from "./useNotePersistence";

type Props = {
  accountKey?: string;
  username: string;
  accounts?: AccountSummary[];
  startupNoteId?: string | null;
  passwordChangeRequired: boolean;
  onSessionChange?: (session: AuthSession) => void;
  onStartupNoteIdChange?: (noteId: string | null) => void;
  onPasswordChangeRequiredChange: (required: boolean) => void;
  onLogout: (nextSession: AuthSession | null) => void;
};

const MOBILE_MEDIA_QUERY = "(max-width: 900px)";
const DEFAULT_GROUP_NAME = "미분류";
const PERF_DEBUG_ENABLED = import.meta.env.DEV;

type PendingGroupPerf = {
  groupId: string | null;
  label: string;
  startTime: number;
  source: "cold" | "warm";
};

export default function NotesPage({
  accountKey,
  username,
  accounts = [],
  startupNoteId = null,
  passwordChangeRequired,
  onSessionChange,
  onStartupNoteIdChange,
  onPasswordChangeRequiredChange,
  onLogout,
}: Props) {
  const navigate = useNavigate();
  const resolvedAccountKey = accountKey || username;
  const [initialWorkspace] = useState<LastWorkspaceState | null>(() =>
    readLastWorkspaceState(resolvedAccountKey)
  );
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    () => initialWorkspace?.groupId ?? null
  );
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [, setCopyStatus] = useState<CopyStatus>("ready");
  const [countStatus, setCountStatus] = useState<CountStatus>("count-ready");
  const [newGroupName, setNewGroupName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchContextDismissed, setSearchContextDismissed] = useState(false);
  const [isAddAccountOpen, setIsAddAccountOpen] = useState(false);
  const [accountSwitchBusy, setAccountSwitchBusy] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const lastRefreshAtRef = useRef(0);
  const workspaceRestoreHandledRef = useRef(!initialWorkspace?.noteId);
  const [isWorkspaceRestored, setIsWorkspaceRestored] = useState(
    () => !initialWorkspace?.noteId
  );
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" && window.matchMedia(MOBILE_MEDIA_QUERY).matches
  );
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>("notes");
  const [focusMode, setFocusMode] = useState<FocusMode>("off");
  const [defaultPreviewEnabled, setDefaultPreviewEnabled] = useState(() =>
    readStorageBoolean(DEFAULT_PREVIEW_MODE_STORAGE_KEY, true)
  );
  const [editorMode, setEditorMode] = useState<"edit" | "preview">(() =>
    defaultPreviewEnabled ? "preview" : "edit"
  );
  const zenMode = focusMode !== "off";
  const [autoFocusEnabled, setAutoFocusEnabled] = useState(() =>
    readStorageBoolean(AUTO_FOCUS_ENABLED_STORAGE_KEY, true)
  );
  const autoFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoFocusInputBurstRef = useRef<AutoFocusInputBurst | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() =>
    readStorageBoolean(SIDEBAR_COLLAPSED_STORAGE_KEY, false)
  );

  function handleToggleSidebar() {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      writeStorageBoolean(SIDEBAR_COLLAPSED_STORAGE_KEY, next);
      return next;
    });
  }

  function handleDefaultPreviewEnabledChange(enabled: boolean) {
    setDefaultPreviewEnabled(enabled);
    writeStorageBoolean(DEFAULT_PREVIEW_MODE_STORAGE_KEY, enabled);
  }

  function cancelAutoFocusTimer() {
    if (autoFocusTimerRef.current) {
      clearTimeout(autoFocusTimerRef.current);
      autoFocusTimerRef.current = null;
    }
    autoFocusInputBurstRef.current = null;
  }

  function handleAutoFocusEnabledChange(enabled: boolean) {
    setAutoFocusEnabled(enabled);
    writeStorageBoolean(AUTO_FOCUS_ENABLED_STORAGE_KEY, enabled);
    cancelAutoFocusTimer();
    if (!enabled) {
      setFocusMode((current) => current === "auto" ? "off" : current);
    }
  }

  // 로그아웃 등으로 페이지를 떠나면 이전 세션의 토스트(되돌리기 포함)를 남기지 않는다.
  useEffect(() => () => {
    cancelAutoFocusTimer();
    toastStore.clear();
  }, []);
  const [titleInputFocusKey, setTitleInputFocusKey] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!selectedNote) {
      cancelAutoFocusTimer();
      setFocusMode("off");
    }
  }, [selectedNote]);

  useEffect(() => {
    cancelAutoFocusTimer();
  }, [selectedNote?.id]);

  useEffect(() => {
    if (isMobile && mobilePanel !== "editor" && zenMode) {
      cancelAutoFocusTimer();
      setFocusMode("off");
    }
  }, [isMobile, mobilePanel, zenMode]);

  useEffect(() => {
    if (isMobile && focusMode === "auto") {
      setFocusMode("off");
    }
  }, [focusMode, isMobile]);

  useEffect(() => {
    if (!selectedNote) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setEditorMode((current) => {
          const nextMode = current === "edit" ? "preview" : "edit";
          if (nextMode === "preview") {
            cancelAutoFocusTimer();
            setFocusMode("off");
          }
          return nextMode;
        });
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedNote]);

  function exitAutoFocus() {
    cancelAutoFocusTimer();
    setFocusMode((current) => current === "auto" ? "off" : current);
  }

  // PC 자동 집중 중 마우스를 크게 움직이면 일반 화면으로 돌아온다.
  useEffect(() => {
    if (isMobile || focusMode !== "auto" || typeof window === "undefined") return undefined;

    let movement: PointerMovementState | null = null;
    const handleMouseMove = (event: MouseEvent) => {
      const result = recordPointerMovement(movement, {
        x: event.clientX,
        y: event.clientY,
        now: Date.now(),
      });
      movement = result.state;
      if (result.shouldExit) exitAutoFocus();
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
    };
  }, [focusMode, isMobile]);

  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [dialogMode, setDialogMode] = useState<"transition" | "conflict" | null>(null);
  const [conflictNote, setConflictNote] = useState<Note | null>(null);
  useEffect(() => {
    if (focusMode === "auto" && dialogMode === "conflict" && !pendingAction) {
      setDialogMode(null);
    }
  }, [dialogMode, focusMode, pendingAction]);
  const [perfSamples, setPerfSamples] = useState<PerfSample[]>([]);
  const [shareInfo, setShareInfo] = useState<{
    share_token: string | null;
    is_active: boolean;
    expires_at: string | null;
    access_count: number;
    share_url: string | null;
  } | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [adminCapability, setAdminCapability] = useState<"checking" | "available" | "unavailable">("checking");
  const [isAdminConsoleOpen, setIsAdminConsoleOpen] = useState(false);
  const [isAccountSecurityOpen, setIsAccountSecurityOpen] = useState(false);
  const [isApiTokenPanelOpen, setIsApiTokenPanelOpen] = useState(false);
  const [accountSecurityBusy, setAccountSecurityBusy] = useState(false);
  const [accountSecurityError, setAccountSecurityError] = useState<string | null>(null);
  const [accountSecuritySuccess, setAccountSecuritySuccess] = useState<string | null>(null);
  const [adminSearchQuery, setAdminSearchQuery] = useState("");
  const deferredAdminSearchQuery = useDeferredValue(adminSearchQuery);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [adminUsersLoading, setAdminUsersLoading] = useState(false);
  const [adminUsersError, setAdminUsersError] = useState<string | null>(null);
  const [adminAuditEntries, setAdminAuditEntries] = useState<AdminPasswordResetAuditEntry[]>([]);
  const [adminAuditLoading, setAdminAuditLoading] = useState(false);
  const [adminAuditError, setAdminAuditError] = useState<string | null>(null);
  const [adminActionError, setAdminActionError] = useState<string | null>(null);
  const [pendingAdminResetUserId, setPendingAdminResetUserId] = useState<string | null>(null);
  const [adminResetBusyUserId, setAdminResetBusyUserId] = useState<string | null>(null);
  const [adminResetResult, setAdminResetResult] = useState<AdminPasswordResetResult | null>(null);
  const [adminPasswordCopyState, setAdminPasswordCopyState] = useState<"idle" | "success" | "error">("idle");
  const [adminUsersReloadKey, setAdminUsersReloadKey] = useState(0);
  const [adminAuditReloadKey, setAdminAuditReloadKey] = useState(0);
  const selectedNoteIdRef = useRef<string | null>(null);
  const selectedNoteUpdatedAtRef = useRef<string | null>(null);
  const titleRef = useRef(title);
  const contentRef = useRef(content);
  const conflictNoteRef = useRef<Note | null>(null);
  const pendingGroupPerfRef = useRef<PendingGroupPerf | null>(null);
  const {
    groups,
    groupsLoaded,
    notes,
    setNotes,
    notesLoadState,
    groupReorderStatus,
    noteReorderStatus,
    notesCacheRef,
    currentScopeKeyRef,
    loadGroups,
    loadNotes,
    setNotesForScope,
    invalidateAllNotesCache,
    upsertGroup,
    removeGroup,
    updateNoteAcrossCaches,
    removeNoteFromCaches,
    moveNoteToTrashInCaches,
    applyCreatedNoteToCaches,
    applyMovedNoteToCaches,
    restoreNoteFromTrashInCaches,
    handleGroupReorder,
    handleNoteReorder,
  } = useNotesData({
    selectedGroupId,
    pendingGroupPerfRef,
  });
  const {
    cancelScheduledSave,
    resetPersistenceSession,
    activateAutoSaveRunner,
    persistCurrentNote,
    handleTitleChange,
    handleContentChange,
    replaceContent,
    handleCopy,
    handleApplyMarkdownFormat,
  } = useNotePersistence({
    selectedNote,
    saveStatus,
    content,
    selectedNoteIdRef,
    selectedNoteUpdatedAtRef,
    titleRef,
    contentRef,
    conflictNoteRef,
    notesCacheRef,
    currentScopeKeyRef,
    setNotes,
    setSelectedNote,
    setTitle,
    setContent,
    setSaveStatus,
    setCopyStatus,
    setCountStatus,
    setConflictNote,
    setDialogMode,
    updateNoteAcrossCaches,
    textareaRef,
  });
  const {
    createNoteImmediately,
    createNote,
    trashNoteImmediately,
    deleteNote,
    restoreNote,
    permanentDeleteNote,
    handleShareToggle,
    logoutImmediately,
    handleLogout,
    handleCreateGroup,
    handleRenameGroup,
    handleDeleteGroup,
    moveNoteGroupImmediately,
    handleMoveNoteGroup,
    handleMoveSelectedNoteGroup,
  } = useNoteActions({
    groups,
    notes,
    selectedNote,
    selectedGroupId,
    shareInfo,
    shareLoading,
    newGroupName,
    onLogout,
    onNoteTrashed: (trashedNoteId) => {
      if (trashedNoteId === startupNoteId) {
        onStartupNoteIdChange?.(null);
      }
    },
    hasBlockingEdits,
    openTransitionDialog,
    clearSelectedNoteView,
    openNote,
    loadNotes,
    applyCreatedNoteToCaches,
    setNotesForScope,
    updateNoteAcrossCaches,
    removeNoteFromCaches,
    moveNoteToTrashInCaches,
    restoreNoteFromTrashInCaches,
    upsertGroup,
    removeGroup,
    invalidateAllNotesCache,
    applyMovedNoteToCaches,
    setSelectedGroupId,
    setNewGroupName,
    setShareInfo,
    setShareLoading,
    setShareError,
  });
  const defaultGroup = groups.find((group) => group.name === DEFAULT_GROUP_NAME) ?? null;
  const defaultGroupId = defaultGroup?.id ?? null;
  const isAdminUser = adminCapability === "available";
  const isSelectedNoteReadOnly = selectedNote?.deleted_at != null;

  useEffect(() => {
    if (passwordChangeRequired) {
      setIsAccountSecurityOpen(true);
      setAccountSecurityError(null);
      setAccountSecuritySuccess(null);
    }
  }, [passwordChangeRequired]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const mediaQuery = window.matchMedia(MOBILE_MEDIA_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
    };

    setIsMobile(mediaQuery.matches);
    mediaQuery.addEventListener("change", handleChange);

    return () => {
      mediaQuery.removeEventListener("change", handleChange);
    };
  }, []);

  // 모바일 휴대폰 뒤로가기: 겹침 화면 닫기 → 패널 되돌리기 → (저장된 경우에만) 앱 나가기
  const canLeaveRef = useRef(true);
  canLeaveRef.current = canLeaveNotesPage(selectedNote, saveStatus);

  useEffect(() => {
    if (!isMobile || typeof window === "undefined") return undefined;

    const guard = installBackGuard({
      stack: backHandlerStack,
      history: window.history,
      win: window,
      canLeave: () => canLeaveRef.current,
      onLeaveBlocked: () => {
        showToast({ message: "저장되지 않은 변경이 있습니다. 저장이 끝난 뒤 다시 시도하세요." });
      },
    });
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (canLeaveRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      guard.uninstall();
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isMobile]);

  useBackHandler(isMobile && mobilePanel !== "notes", () => setMobilePanel("notes"));
  useBackHandler(isMobile && zenMode, () => {
    cancelAutoFocusTimer();
    setFocusMode("off");
  });
  useBackHandler(isApiTokenPanelOpen, () => setIsApiTokenPanelOpen(false));

  useEffect(() => {
    let cancelled = false;

    setAdminUsersLoading(true);
    api.admin.listUsers({ limit: 8 })
      .then((users) => {
        if (cancelled) return;
        setAdminCapability("available");
        setAdminUsers(users);
        setAdminUsersError(null);
      })
      .catch((error) => {
        if (cancelled) return;

        if (error instanceof ApiError && (
          error.code === "FORBIDDEN" ||
          error.code === "UNAUTHORIZED"
        )) {
          setAdminCapability("unavailable");
          setAdminUsers([]);
          setAdminUsersError(null);
          return;
        }

        setAdminCapability("unavailable");
        setAdminUsers([]);
        setAdminUsersError(error instanceof Error ? error.message : "운영 권한을 확인하지 못했습니다.");
      })
      .finally(() => {
        if (!cancelled) {
          setAdminUsersLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isAdminUser || !isAdminConsoleOpen) return undefined;

    let cancelled = false;
    setAdminUsersLoading(true);
    setAdminUsersError(null);

    api.admin.listUsers({
      search: deferredAdminSearchQuery.trim() || undefined,
      limit: deferredAdminSearchQuery.trim() ? 12 : 8,
    })
      .then((users) => {
        if (!cancelled) {
          setAdminUsers(users);
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setAdminUsers([]);
        setAdminUsersError(error instanceof Error ? error.message : "사용자 목록을 불러오지 못했습니다.");
      })
      .finally(() => {
        if (!cancelled) {
          setAdminUsersLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [deferredAdminSearchQuery, adminUsersReloadKey, isAdminConsoleOpen, isAdminUser]);

  useEffect(() => {
    if (!isAdminUser || !isAdminConsoleOpen) return undefined;

    let cancelled = false;
    setAdminAuditLoading(true);
    setAdminAuditError(null);

    api.admin.listPasswordResetAudit(8)
      .then((entries) => {
        if (!cancelled) {
          setAdminAuditEntries(entries);
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setAdminAuditEntries([]);
        setAdminAuditError(error instanceof Error ? error.message : "감사 이력을 불러오지 못했습니다.");
      })
      .finally(() => {
        if (!cancelled) {
          setAdminAuditLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [adminAuditReloadKey, isAdminConsoleOpen, isAdminUser]);

  useEffect(() => {
    if (!PERF_DEBUG_ENABLED) return;

    const pending = pendingGroupPerfRef.current;
    if (!pending || pending.groupId !== selectedGroupId) return;

    afterNextPaint(() => {
      const current = pendingGroupPerfRef.current;
      if (!current || current.groupId !== selectedGroupId) return;

      pendingGroupPerfRef.current = null;
      recordPerfSample({
        id: `group-${selectedGroupId ?? "all"}-${Date.now()}`,
        kind: "group-switch",
        label: current.label,
        durationMs: performance.now() - current.startTime,
        summary: `${current.source === "warm" ? "캐시" : "네트워크"} · ${notes.length}개 노트 렌더`,
        measuredAt: new Date().toISOString(),
      });
    });
  }, [notes, selectedGroupId]);

  useEffect(() => {
    if (!isMobile) return;
    if (mobilePanel === "editor" && !selectedNote) {
      setMobilePanel("notes");
    }
  }, [isMobile, mobilePanel, selectedNote]);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  useEffect(() => {
    setSearchContextDismissed(false);
  }, [searchQuery, selectedNote?.id]);

  useEffect(() => {
    contentRef.current = content;
  }, [content]);

  useEffect(() => {
    if (countStatus !== "count-stale") return undefined;

    const timer = setTimeout(() => {
      setCountStatus("count-ready");
    }, 0);

    return () => clearTimeout(timer);
  }, [countStatus, selectedNote?.id, content]);

  useEffect(() => {
    if (adminPasswordCopyState === "idle") return undefined;

    const timer = setTimeout(() => {
      setAdminPasswordCopyState("idle");
    }, 2000);

    return () => clearTimeout(timer);
  }, [adminPasswordCopyState]);

  useEffect(() => {
    if (!selectedNote) {
      setShareInfo(null);
      setShareError(null);
      return;
    }
    if (selectedNote.deleted_at != null) {
      setShareInfo(null);
      setShareError(null);
      setShareLoading(false);
      return;
    }
    setShareError(null);
    setShareLoading(true);
    api.notes.share.get(selectedNote.id)
      .then((info) => {
        setShareInfo(info);
      })
      .catch(() => {
        setShareInfo(null);
        setShareError("공유 상태를 불러오지 못했습니다.");
      })
      .finally(() => {
        setShareLoading(false);
      });
  }, [selectedNote?.deleted_at, selectedNote?.id]);

  function afterNextPaint(callback: () => void) {
    if (typeof window === "undefined") {
      callback();
      return;
    }

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(callback);
    });
  }

  function recordPerfSample(sample: PerfSample) {
    if (!PERF_DEBUG_ENABLED) return;

    setPerfSamples((prev) => appendPerfSample(prev, sample));
    console.info(buildPerfConsoleLine(sample));
  }

  function getGroupLabel(groupId: string | null) {
    if (groupId === null) return "전체 노트";
    if (groupId === TRASH_NOTES_SCOPE_KEY) return "휴지통";
    return groups.find((group) => group.id === groupId)?.name ?? "그룹";
  }

  function openAdminConsole() {
    setIsAdminConsoleOpen(true);
    setAdminActionError(null);
  }

  function openAccountSecurity() {
    setIsAccountSecurityOpen(true);
    setAccountSecurityError(null);
    setAccountSecuritySuccess(null);
  }

  function handleOpenGuide() {
    if (hasBlockingEdits()) {
      openTransitionDialog({ type: "open-guide" });
      return;
    }
    navigate("/guide");
  }

  function closeAccountSecurity() {
    if (passwordChangeRequired) return;
    setIsAccountSecurityOpen(false);
    setAccountSecurityError(null);
    setAccountSecuritySuccess(null);
  }

  function closeAdminConsole() {
    setIsAdminConsoleOpen(false);
    setAdminSearchQuery("");
    setPendingAdminResetUserId(null);
    setAdminActionError(null);
    setAdminResetResult(null);
    setAdminPasswordCopyState("idle");
  }

  async function handleChangePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }) {
    setAccountSecurityBusy(true);
    setAccountSecurityError(null);
    setAccountSecuritySuccess(null);

    try {
      await api.auth.changePassword(payload.currentPassword, payload.newPassword);
      onPasswordChangeRequiredChange(false);
      setAccountSecuritySuccess("비밀번호를 변경했습니다. 현재 세션만 유지되고 다른 세션은 로그아웃됩니다.");
      if (passwordChangeRequired) {
        setIsAccountSecurityOpen(false);
      }
    } catch (error) {
      setAccountSecurityError(
        error instanceof Error ? error.message : "비밀번호를 변경하지 못했습니다."
      );
    } finally {
      setAccountSecurityBusy(false);
    }
  }

  async function handleAdminPasswordReset(userId: string) {
    setAdminResetBusyUserId(userId);
    setAdminActionError(null);

    try {
      const result = await api.admin.resetPassword(userId);
      setAdminResetResult(result);
      setPendingAdminResetUserId(null);
      setAdminPasswordCopyState("idle");
      setAdminUsersReloadKey((prev) => prev + 1);
      setAdminAuditReloadKey((prev) => prev + 1);
    } catch (error) {
      setAdminActionError(error instanceof Error ? error.message : "비밀번호를 초기화하지 못했습니다.");
    } finally {
      setAdminResetBusyUserId(null);
    }
  }

  async function handleAdminPasswordCopy() {
    if (!adminResetResult || typeof navigator === "undefined" || !navigator.clipboard) {
      setAdminPasswordCopyState("error");
      return;
    }

    try {
      await navigator.clipboard.writeText(adminResetResult.tempPassword);
      setAdminPasswordCopyState("success");
    } catch {
      setAdminPasswordCopyState("error");
    }
  }

  function hasBlockingEdits() {
    return hasBlockingEditsForNote(selectedNote, saveStatus);
  }

  function openTransitionDialog(action: PendingAction) {
    cancelScheduledSave();
    setPendingAction(action);
    setDialogMode(getTransitionDialogMode(saveStatus));
  }

  function applyGroupSelection(groupId: string | null) {
    workspaceRestoreHandledRef.current = true;
    setIsWorkspaceRestored(true);
    if (PERF_DEBUG_ENABLED) {
      pendingGroupPerfRef.current = {
        groupId,
        label: getGroupLabel(groupId),
        startTime: performance.now(),
        source: "cold",
      };
    }

    setSelectedGroupId(groupId);
    void loadNotes(groupId ?? undefined, { preferCache: true }).catch(() => {});
    if (shouldClearSelectedNoteOnGroupSelection(groupId, selectedNote)) {
      clearSelectedNoteView();
      return;
    }
    const nextMobilePanel = getNextMobilePanelAfterGroupSelection(isMobile);
    if (nextMobilePanel) {
      setMobilePanel(nextMobilePanel);
    }
  }

  function selectGroup(groupId: string | null) {
    if (shouldOpenTransitionForGroupSelection({
      selectedGroupId,
      nextGroupId: groupId,
      selectedNote,
      saveStatus,
    })) {
      openTransitionDialog({ type: "select-group", groupId });
      return;
    }
    if (shouldRevealMobileNotesPanelForGroupSelection({
      isMobile,
      selectedGroupId,
      nextGroupId: groupId,
    })) {
      setMobilePanel("notes");
      return;
    }
    if (groupId === selectedGroupId) return;
    applyGroupSelection(groupId);
  }

  function clearSelectedNoteView() {
    const nextEditorState = getClearedNoteEditorState({ isMobile });

    resetPersistenceSession();
    selectedNoteIdRef.current = null;
    selectedNoteUpdatedAtRef.current = null;
    setSelectedNote(nextEditorState.selectedNote);
    titleRef.current = "";
    contentRef.current = "";
    setTitle(nextEditorState.title);
    setContent(nextEditorState.content);
    setSaveStatus(nextEditorState.saveStatus);
    setCopyStatus(nextEditorState.copyStatus);
    setCountStatus(nextEditorState.countStatus);
    conflictNoteRef.current = null;
    setConflictNote(nextEditorState.conflictNote);
    setPendingAction(nextEditorState.pendingAction);
    setDialogMode(nextEditorState.dialogMode);
    setEditorMode(defaultPreviewEnabled ? "preview" : "edit");
    if (nextEditorState.mobilePanel) {
      setMobilePanel(nextEditorState.mobilePanel);
    }
  }

  function openNote(note: Note, options?: { isNewlyCreated?: boolean }) {
    const noteOpenStart = PERF_DEBUG_ENABLED ? performance.now() : 0;
    const nextEditorState = getOpenedNoteEditorState({ note, isMobile });
    const initialDraftTitle = options?.isNewlyCreated ? "" : nextEditorState.title;

    workspaceRestoreHandledRef.current = true;
    setIsWorkspaceRestored(true);
    resetPersistenceSession();
    selectedNoteIdRef.current = note.id;
    selectedNoteUpdatedAtRef.current = note.updated_at;
    titleRef.current = initialDraftTitle;
    contentRef.current = note.content;
    conflictNoteRef.current = null;
    if (note.deleted_at == null) {
      activateAutoSaveRunner(note.id);
    }
    setSelectedNote(nextEditorState.selectedNote);
    setTitle(initialDraftTitle);
    setContent(nextEditorState.content);
    setSaveStatus(nextEditorState.saveStatus);
    setCopyStatus(nextEditorState.copyStatus);
    setCountStatus(nextEditorState.countStatus);
    setConflictNote(nextEditorState.conflictNote);
    setPendingAction(nextEditorState.pendingAction);
    setDialogMode(nextEditorState.dialogMode);
    if (options?.isNewlyCreated) {
      setEditorMode("edit");
    }
    if (nextEditorState.mobilePanel) {
      setMobilePanel(nextEditorState.mobilePanel);
    }
    if (options?.isNewlyCreated) {
      setTitleInputFocusKey((prev) => prev + 1);
    }

    if (PERF_DEBUG_ENABLED) {
      const noteId = note.id;
      const titleLabel = note.title || "(제목 없음)";
      const contentLength = note.content.length;

      afterNextPaint(() => {
        if (selectedNoteIdRef.current !== noteId) return;

        recordPerfSample({
          id: `note-${noteId}-${Date.now()}`,
          kind: "note-open",
          label: titleLabel,
          durationMs: performance.now() - noteOpenStart,
          summary: `본문 ${contentLength}자 렌더`,
          measuredAt: new Date().toISOString(),
        });
      });
    }
  }

  function openNoteAcrossGroupIfNeeded(note: Note) {
    if (
      selectedGroupId === TRASH_NOTES_SCOPE_KEY ||
      (selectedGroupId !== null && note.group_id !== selectedGroupId)
    ) {
      const nextGroupId = note.group_id ?? null;
      setSelectedGroupId(nextGroupId);
      void loadNotes(nextGroupId ?? undefined, { preferCache: true }).catch(() => {});
    }
    openNote(note);
  }

  function selectNote(note: Note) {
    if (shouldOpenTransitionForNoteSelection({
      selectedNote,
      nextNote: note,
      saveStatus,
    })) {
      openTransitionDialog({ type: "select-note", note });
      return;
    }
    if (shouldRevealMobileEditorForNoteSelection({
      isMobile,
      selectedNote,
      nextNote: note,
    })) {
      const nextMobilePanel = getNextMobilePanelAfterNoteSelection(isMobile);
      if (nextMobilePanel) {
        setMobilePanel(nextMobilePanel);
      }
      return;
    }
    if (note.id === selectedNote?.id) return;
    openNote(note);
  }

  // 저장된 마지막 그룹이 삭제된 경우 전체 노트로 안전하게 폴백한다.
  useEffect(() => {
    if (!groupsLoaded) return;
    if (selectedGroupId === null || selectedGroupId === TRASH_NOTES_SCOPE_KEY) return;
    const exists = groups.some((group) => group.id === selectedGroupId);
    if (!exists) {
      setSelectedGroupId(null);
      void loadNotes(undefined, { preferCache: true }).catch(() => {});
    }
  }, [groups, groupsLoaded, selectedGroupId, loadNotes]);

  // 재진입·새로고침·계정 전환 시 마지막으로 보던 노트를 복원한다.
  useEffect(() => {
    if (workspaceRestoreHandledRef.current) return;
    const targetNoteId = initialWorkspace?.noteId ?? null;
    if (!targetNoteId || selectedNote) {
      workspaceRestoreHandledRef.current = true;
      setIsWorkspaceRestored(true);
      return;
    }
    if (notesLoadState !== "ready") return;

    workspaceRestoreHandledRef.current = true;
    const matchedNote = notes.find(
      (note) => note.id === targetNoteId && note.deleted_at == null
    );
    if (matchedNote) {
      openNote(matchedNote);
      return;
    }

    if (selectedGroupId !== null) {
      void api.notes.get(targetNoteId)
        .then((fetchedNote) => {
          if (selectedNoteIdRef.current !== null) return;
          if (fetchedNote.deleted_at != null) return;
          openNoteAcrossGroupIfNeeded(fetchedNote);
        })
        .catch(() => {
          // 삭제되었거나 접근 불가한 노트는 조용히 복원을 건너뛴다.
        })
        .finally(() => {
          setIsWorkspaceRestored(true);
        });
      return;
    }

    setIsWorkspaceRestored(true);
  }, [initialWorkspace, loadNotes, notes, notesLoadState, selectedGroupId, selectedNote]);

  // 현재 작업 위치(그룹·노트)를 계정별로 저장한다. (휴지통 및 삭제된 노트는 제외)
  useEffect(() => {
    if (!isWorkspaceRestored) return;
    if (selectedGroupId === TRASH_NOTES_SCOPE_KEY) return;
    if (selectedNote && selectedNote.deleted_at != null) return;
    writeLastWorkspaceState(resolvedAccountKey, {
      groupId: selectedGroupId,
      noteId: selectedNote?.id ?? null,
    });
  }, [isWorkspaceRestored, resolvedAccountKey, selectedGroupId, selectedNote]);

  async function handleToggleStartupNote(noteId: string) {
    const nextNoteId = startupNoteId === noteId ? null : noteId;
    try {
      const result = await api.auth.setStartupNote(nextNoteId);
      onStartupNoteIdChange?.(result.startupNoteId);
      showToast({
        message: result.startupNoteId
          ? "고정 노트로 설정했습니다. 목록 상단 핀 버튼으로 언제든 바로 이동할 수 있습니다."
          : "고정 노트 설정을 해제했습니다.",
      });
    } catch (error) {
      showToast({
        tone: "error",
        message: error instanceof ApiError ? error.message : "고정 노트 설정을 변경하지 못했습니다.",
      });
    }
  }

  async function handleOpenPinnedNote() {
    if (!startupNoteId) return;
    if (selectedNote?.id === startupNoteId) {
      const nextMobilePanel = getNextMobilePanelAfterNoteSelection(isMobile);
      if (nextMobilePanel) {
        setMobilePanel(nextMobilePanel);
      }
      return;
    }

    const localMatch = notes.find(
      (note) => note.id === startupNoteId && note.deleted_at == null
    );
    let targetNote: Note | null = localMatch ?? null;

    if (!targetNote) {
      try {
        const fetched = await api.notes.get(startupNoteId);
        if (fetched.deleted_at != null) {
          onStartupNoteIdChange?.(null);
          showToast({ message: "고정 노트가 휴지통에 있어 설정을 해제했습니다." });
          return;
        }
        targetNote = fetched;
      } catch {
        onStartupNoteIdChange?.(null);
        showToast({ tone: "error", message: "고정 노트를 찾을 수 없어 설정을 해제했습니다." });
        return;
      }
    }

    if (shouldOpenTransitionForNoteSelection({
      selectedNote,
      nextNote: targetNote,
      saveStatus,
    })) {
      openTransitionDialog({ type: "select-note", note: targetNote });
      return;
    }

    openNoteAcrossGroupIfNeeded(targetNote);
  }

  async function switchAccountImmediately(userId: string) {
    if (accountSwitchBusy) return;
    setAccountSwitchBusy(true);
    try {
      const nextSession = await api.auth.switchAccount(userId);
      onSessionChange?.(nextSession);
    } catch (error) {
      showToast({
        tone: "error",
        message: error instanceof ApiError ? error.message : "계정을 전환하지 못했습니다.",
      });
    } finally {
      setAccountSwitchBusy(false);
    }
  }

  function handleSwitchAccount(userId: string) {
    if (hasBlockingEdits()) {
      openTransitionDialog({ type: "switch-account", userId });
      return;
    }
    void switchAccountImmediately(userId);
  }

  function handleRequestAddAccount() {
    if (hasBlockingEdits()) {
      openTransitionDialog({ type: "add-account" });
      return;
    }
    setIsAddAccountOpen(true);
  }

  function handleLogoutAll() {
    void handleLogout("all");
  }

  async function handleRefreshNotes(options?: { silent?: boolean }) {
    if (isRefreshing) return;
    lastRefreshAtRef.current = Date.now();
    setIsRefreshing(true);
    try {
      await Promise.all([
        loadGroups({ preferCache: true }),
        loadNotes(selectedGroupId ?? undefined, { preferCache: true }),
      ]);

      const currentNoteId = selectedNoteIdRef.current;
      if (currentNoteId && !hasBlockingEdits()) {
        try {
          const latestNote = await api.notes.get(currentNoteId);
          if (selectedNoteIdRef.current === currentNoteId) {
            if (latestNote.deleted_at != null && selectedGroupId !== TRASH_NOTES_SCOPE_KEY) {
              clearSelectedNoteView();
            } else {
              selectedNoteUpdatedAtRef.current = latestNote.updated_at;
              titleRef.current = latestNote.title;
              contentRef.current = latestNote.content;
              setSelectedNote(latestNote);
              setTitle(latestNote.title);
              setContent(latestNote.content);
              updateNoteAcrossCaches(latestNote);
            }
          }
        } catch (error) {
          if (error instanceof ApiError && error.code === "NOT_FOUND") {
            clearSelectedNoteView();
          }
        }
      }

      if (!options?.silent) {
        showToast({ tone: "success", message: "최신 노트를 불러왔습니다." });
      }
    } catch (error) {
      if (!options?.silent) {
        showToast({
          tone: "error",
          message: error instanceof ApiError ? error.message : "노트를 새로고침하지 못했습니다.",
        });
      }
    } finally {
      setIsRefreshing(false);
    }
  }

  // 다른 앱/LLM 창에서 돌아올 때 미저장 편집이 없으면 조용히 최신 상태를 동기화한다.
  useEffect(() => {
    if (typeof document === "undefined") return undefined;

    const AUTO_REFRESH_THROTTLE_MS = 5_000;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (isRefreshing || hasBlockingEdits()) return;
      if (Date.now() - lastRefreshAtRef.current < AUTO_REFRESH_THROTTLE_MS) return;
      void handleRefreshNotes({ silent: true });
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [hasBlockingEdits, isRefreshing, selectedGroupId]);

  async function executePendingAction(action: PendingAction) {
    if (action.type === "select-note") {
      openNoteAcrossGroupIfNeeded(action.note);
      return;
    }

    if (action.type === "select-group") {
      applyGroupSelection(action.groupId);
      return;
    }

    if (action.type === "create-note") {
      await createNoteImmediately();
      return;
    }

    if (action.type === "delete-note") {
      await trashNoteImmediately(action.noteId);
      return;
    }

    if (action.type === "move-note-group") {
      await moveNoteGroupImmediately(action.noteId, action.groupId);
      return;
    }

    if (action.type === "open-guide") {
      navigate("/guide");
      return;
    }

    if (action.type === "switch-account") {
      await switchAccountImmediately(action.userId);
      return;
    }

    if (action.type === "add-account") {
      setIsAddAccountOpen(true);
      return;
    }

    await logoutImmediately(action.scope);
  }

  useEffect(() => {
    if (shouldClearSelectedNoteWhenMissingFromGroup({
      selectedNote,
      selectedGroupId,
      notes,
      notesLoadState,
    })) {
      clearSelectedNoteView();
    }
  }, [notes, notesLoadState, selectedGroupId, selectedNote, isMobile]);


  async function handleDialogPrimaryAction() {
    const saved = await persistCurrentNote(dialogMode === "conflict");
    if (!saved) return;

    const action = pendingAction;
    setPendingAction(null);
    setDialogMode(null);

    if (action) {
      await executePendingAction(action);
    }
  }

  async function handleDialogDiscardAction() {
    const action = pendingAction;
    cancelScheduledSave();
    setPendingAction(null);
    setDialogMode(null);
    conflictNoteRef.current = null;
    setConflictNote(null);
    setSaveStatus("saved");
    setCopyStatus("ready");

    if (action) {
      await executePendingAction(action);
    }
  }

  function handleDialogCancelAction() {
    setPendingAction(null);
    setDialogMode(null);
  }

  useBackHandler(dialogMode !== null, handleDialogCancelAction);
  useBackHandler(isAccountSecurityOpen, closeAccountSecurity);
  useBackHandler(isAdminConsoleOpen, closeAdminConsole);

  async function handleRetrySave() {
    await persistCurrentNote(saveStatus === "conflict");
  }

  const charCount = countGraphemes(content);
  const {
    filteredNotes,
    isSearchActive,
    isTrashView,
    saveLabel,
    groupListStatusLabel,
    effectiveNoteListStatusLabel,
    currentGroupLabel,
    showGroupsPanel,
    showNotesPanel,
    showEditorPanel,
  } = deriveNotesPageState({
    groups,
    notes,
    searchQuery,
    saveStatus,
    groupReorderStatus,
    noteReorderStatus,
    notesLoadState,
    selectedGroupId,
    isMobile,
    mobilePanel,
    zenMode,
    isSidebarCollapsed,
  });

  useEffect(() => {
    if (editorMode !== "preview" || !selectedNote || dialogMode) return undefined;
    if (isAccountSecurityOpen || isApiTokenPanelOpen || isAdminConsoleOpen || isAddAccountOpen) {
      return undefined;
    }

    const handlePreviewKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const direction = getPreviewKeyboardDirection(event);
      if (!direction) return;

      const { prevNote, nextNote } = getAdjacentNotes(filteredNotes, selectedNote.id);
      const targetNote = direction === "prev" ? prevNote : nextNote;
      if (!targetNote) return;

      event.preventDefault();
      selectNote(targetNote);
    };

    window.addEventListener("keydown", handlePreviewKeyDown);
    return () => window.removeEventListener("keydown", handlePreviewKeyDown);
  }, [
    dialogMode,
    editorMode,
    filteredNotes,
    isAccountSecurityOpen,
    isAddAccountOpen,
    isAdminConsoleOpen,
    isApiTokenPanelOpen,
    selectedNote,
  ]);

  const selectedNoteGroupValue = selectedNote
    ? getNoteGroupSelectValue(selectedNote.group_id, defaultGroupId)
    : "";
  const effectiveSaveLabel = isSelectedNoteReadOnly ? "읽기 전용" : saveLabel;
  const deletedAtLabel = selectedNote?.deleted_at
    ? new Date(selectedNote.deleted_at).toLocaleString("ko-KR")
    : null;

  const isConflictDialog = dialogMode === "conflict";
  const primaryDialogLabel =
    isConflictDialog
      ? pendingAction ? "덮어쓰고 이동" : "덮어쓰기"
      : saveStatus === "error" ? "다시 저장 후 이동" : "저장 후 이동";
  const dialogTitle =
    isConflictDialog ? "저장 충돌이 발생했습니다." : "미저장 변경이 있습니다.";
  const dialogDescription =
    isConflictDialog
      ? "다른 세션에서 먼저 저장되었습니다. 최신 서버 내용을 확인한 뒤 덮어쓸지 결정하세요."
      : saveStatus === "error"
        ? "마지막 입력값은 유지되어 있습니다. 다시 저장하거나 버리고 이동할 수 있습니다."
        : "현재 편집 중인 내용을 저장한 뒤 이동할지, 버리고 이동할지 선택하세요.";
  return (
    <>
      <NotesPageLayout
        styles={styles}
        isMobile={isMobile}
        mobilePanel={mobilePanel}
        setMobilePanel={setMobilePanel}
        showGroupsPanel={showGroupsPanel}
        showNotesPanel={showNotesPanel}
        showEditorPanel={showEditorPanel}
        username={username}
        groups={groups}
        selectedGroupId={selectedGroupId}
        isTrashView={isTrashView}
        currentGroupLabel={currentGroupLabel}
        defaultGroupId={defaultGroupId}
        defaultGroupName={DEFAULT_GROUP_NAME}
        groupListStatusLabel={groupListStatusLabel}
        noteListStatusLabel={effectiveNoteListStatusLabel}
        notes={filteredNotes}
        totalNotesCount={notes.length}
        notesLoadState={notesLoadState}
        selectedNote={selectedNote}
        searchQuery={searchQuery}
        selectedNoteGroupValue={selectedNoteGroupValue}
        title={title}
        content={content}
        saveLabel={effectiveSaveLabel}
        saveStatus={saveStatus}
        selectedNoteDeletedAtLabel={deletedAtLabel}
        charCount={charCount}
        countStatus={countStatus}
        newGroupName={newGroupName}
        groupReorderBusy={groupReorderStatus === "saving"}
        noteReorderBusy={noteReorderStatus === "saving"}
        dialogMode={dialogMode}
        dialogTitle={dialogTitle}
        dialogDescription={dialogDescription}
        primaryDialogLabel={primaryDialogLabel}
        isConflictDialog={isConflictDialog}
        conflictNote={conflictNote}
        hasPendingAction={Boolean(pendingAction)}
        perfDebugEnabled={PERF_DEBUG_ENABLED}
        perfSamples={perfSamples}
        searchContextVisible={!searchContextDismissed}
        showAdminConsoleButton={isAdminUser}
        passwordChangeRequired={passwordChangeRequired}
        onLogout={() => {
          void handleLogout();
        }}
        onOpenGuide={handleOpenGuide}
        onOpenApiTokens={() => setIsApiTokenPanelOpen(true)}
        onOpenAccountSecurity={openAccountSecurity}
        onOpenAdminConsole={openAdminConsole}
        onSelectGroup={selectGroup}
        onRenameGroup={(groupId, groupName) => {
          void handleRenameGroup(groupId, groupName);
        }}
        onDeleteGroup={(groupId) => {
          void handleDeleteGroup(groupId);
        }}
        onReorderGroups={(nextGroups) => {
          void handleGroupReorder(nextGroups);
        }}
        onCreateGroup={(event) => {
          void handleCreateGroup(event);
        }}
        onNewGroupNameChange={(event) => setNewGroupName(event.target.value)}
        onCreateNote={() => {
          void createNote();
        }}
        onSearchQueryChange={(event) => setSearchQuery(event.target.value)}
        onClearSearch={() => setSearchQuery("")}
        onSelectNote={selectNote}
        onDeleteNote={(noteId) => {
          void deleteNote(noteId);
        }}
        onRestoreNote={(noteId) => {
          void restoreNote(noteId);
        }}
        onPermanentDeleteNote={(noteId) => {
          void permanentDeleteNote(noteId);
        }}
        onMoveNoteGroup={(note, groupId) => {
          void handleMoveNoteGroup(note, groupId);
        }}
        onReorderNotes={(nextNotes) => {
          if (isSearchActive) return;
          void handleNoteReorder(nextNotes);
        }}
        onTitleChange={handleTitleChange}
        onContentChange={(event) => {
          handleContentChange(event);
          if (shouldScheduleAutoFocus({
            enabled: autoFocusEnabled,
            isMobile,
            hasEditableNote: Boolean(selectedNote && selectedNote.deleted_at == null),
            focusMode,
          })) {
            const { burst, delayMs } = recordAutoFocusInput(
              autoFocusInputBurstRef.current,
              Date.now()
            );
            autoFocusInputBurstRef.current = burst;
            if (delayMs !== null && !autoFocusTimerRef.current) {
              autoFocusTimerRef.current = setTimeout(() => {
                setFocusMode((current) => current === "off" ? "auto" : current);
                autoFocusTimerRef.current = null;
                autoFocusInputBurstRef.current = null;
              }, delayMs);
            }
          }
        }}
        onMoveSelectedNoteGroup={(groupId) => {
          void handleMoveSelectedNoteGroup(groupId);
        }}
        onRetrySave={() => {
          void handleRetrySave();
        }}
        onOpenConflictDialog={() => setDialogMode("conflict")}
        onCopy={() => {
          void handleCopy();
        }}
        onShowSearchContext={() => setSearchContextDismissed(false)}
        onHideSearchContext={() => setSearchContextDismissed(true)}
        onDialogPrimaryAction={() => {
          void handleDialogPrimaryAction();
        }}
        onDialogDiscardAction={() => {
          void handleDialogDiscardAction();
        }}
        onDialogCancelAction={handleDialogCancelAction}
        onRetryLoadNotes={() => {
          void loadNotes(selectedGroupId ?? undefined).catch(() => {});
        }}
        shareInfo={shareInfo}
        shareLoading={shareLoading}
        shareError={shareError}
        onShareToggle={handleShareToggle}
        zenMode={zenMode}
        autoFocusMode={focusMode === "auto"}
        onExitAutoFocus={exitAutoFocus}
        autoFocusEnabled={autoFocusEnabled}
        onAutoFocusEnabledChange={handleAutoFocusEnabledChange}
        onToggleZenMode={() => {
          cancelAutoFocusTimer();
          setFocusMode((current) => toggleManualFocusMode(current));
        }}
        titleInputFocusKey={titleInputFocusKey}
        textareaRef={textareaRef}
        onApplyMarkdownFormat={handleApplyMarkdownFormat}
        editorMode={editorMode}
        onEditorModeChange={(nextMode) => {
          setEditorMode(nextMode);
          if (nextMode === "preview") {
            cancelAutoFocusTimer();
            if (focusMode !== "off") {
              setFocusMode("off");
            }
          }
        }}
        onToggleMarkdownTask={(taskIndex) => {
          if (!selectedNote || selectedNote.deleted_at != null) return;
          const nextContent = toggleMarkdownTaskAtIndex(contentRef.current, taskIndex);
          if (nextContent !== contentRef.current) {
            replaceContent(nextContent);
          }
        }}
        isSidebarCollapsed={isSidebarCollapsed}
        onToggleSidebar={handleToggleSidebar}
        accounts={accounts}
        accountSwitchBusy={accountSwitchBusy}
        startupNoteId={startupNoteId}
        onToggleStartupNote={(noteId) => {
          void handleToggleStartupNote(noteId);
        }}
        onOpenPinnedNote={() => {
          void handleOpenPinnedNote();
        }}
        defaultPreviewEnabled={defaultPreviewEnabled}
        onDefaultPreviewEnabledChange={handleDefaultPreviewEnabledChange}
        onSwitchAccount={handleSwitchAccount}
        onRequestAddAccount={handleRequestAddAccount}
        onLogoutAll={handleLogoutAll}
        isRefreshing={isRefreshing}
        onRefresh={() => {
          void handleRefreshNotes();
        }}
      />
      <AddAccountModal
        open={isAddAccountOpen}
        onClose={() => setIsAddAccountOpen(false)}
        onAdded={(nextSession) => {
          setIsAddAccountOpen(false);
          onSessionChange?.(nextSession);
        }}
      />
      <AccountSecurityPanel
        isOpen={isAccountSecurityOpen}
        required={passwordChangeRequired}
        username={username}
        submitting={accountSecurityBusy}
        errorMessage={accountSecurityError}
        successMessage={accountSecuritySuccess}
        onClose={closeAccountSecurity}
        onLogout={() => {
          void handleLogout();
        }}
        onSubmit={(payload) => {
          void handleChangePassword(payload);
        }}
      />
      <ApiTokenPanel
        isOpen={isApiTokenPanelOpen}
        onClose={() => setIsApiTokenPanelOpen(false)}
        onOpenApiDocs={() => {
          setIsApiTokenPanelOpen(false);
          navigate("/api-docs");
        }}
      />
      <AdminConsolePanel
        isOpen={isAdminConsoleOpen}
        currentUsername={username}
        searchQuery={adminSearchQuery}
        users={adminUsers}
        usersLoading={adminUsersLoading}
        usersError={adminUsersError}
        auditEntries={adminAuditEntries}
        auditLoading={adminAuditLoading}
        auditError={adminAuditError}
        actionError={adminActionError}
        pendingResetUserId={pendingAdminResetUserId}
        resetBusyUserId={adminResetBusyUserId}
        resetResult={adminResetResult}
        passwordCopyState={adminPasswordCopyState}
        onClose={closeAdminConsole}
        onSearchQueryChange={setAdminSearchQuery}
        onRequestReset={setPendingAdminResetUserId}
        onCancelReset={() => setPendingAdminResetUserId(null)}
        onConfirmReset={(userId) => {
          void handleAdminPasswordReset(userId);
        }}
        onCopyPassword={() => {
          void handleAdminPasswordCopy();
        }}
        onDismissResetResult={() => setAdminResetResult(null)}
      />
      <ToastViewport zenMode={zenMode} isMobile={isMobile} />
    </>
  );

}

