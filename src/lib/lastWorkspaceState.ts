import { TRASH_NOTES_SCOPE_KEY } from "./noteCache";

export const LAST_WORKSPACE_STORAGE_PREFIX = "note-editor:last-workspace:";

export type LastWorkspaceState = {
  groupId: string | null;
  noteId: string | null;
};

export function getLastWorkspaceStorageKey(accountKey: string): string {
  return `${LAST_WORKSPACE_STORAGE_PREFIX}${accountKey}`;
}

export function sanitizeLastWorkspaceState(
  state: LastWorkspaceState
): LastWorkspaceState | null {
  if (state.groupId === TRASH_NOTES_SCOPE_KEY) {
    return null;
  }

  return {
    groupId: typeof state.groupId === "string" && state.groupId.length > 0 ? state.groupId : null,
    noteId: typeof state.noteId === "string" && state.noteId.length > 0 ? state.noteId : null,
  };
}

export function readLastWorkspaceState(accountKey: string): LastWorkspaceState | null {
  if (!accountKey || typeof window === "undefined" || !window.localStorage) {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(getLastWorkspaceStorageKey(accountKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastWorkspaceState> | null;
    if (!parsed || typeof parsed !== "object") return null;
    return sanitizeLastWorkspaceState({
      groupId: parsed.groupId ?? null,
      noteId: parsed.noteId ?? null,
    });
  } catch {
    return null;
  }
}

export function writeLastWorkspaceState(
  accountKey: string,
  state: LastWorkspaceState
): void {
  if (!accountKey || typeof window === "undefined" || !window.localStorage) {
    return;
  }

  const sanitized = sanitizeLastWorkspaceState(state);
  if (!sanitized) return;

  try {
    window.localStorage.setItem(
      getLastWorkspaceStorageKey(accountKey),
      JSON.stringify(sanitized)
    );
  } catch {
    // quota exceeded or private mode ignore
  }
}
