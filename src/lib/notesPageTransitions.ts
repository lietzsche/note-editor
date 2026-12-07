import type { Note } from "./api";
import type { LoadState, SaveStatus } from "../pages/notesPageDerivations";
import { TRASH_NOTES_SCOPE_KEY } from "./noteCache";

export type PendingAction =
  | { type: "select-note"; note: Note }
  | { type: "select-group"; groupId: string | null }
  | { type: "create-note" }
  | { type: "delete-note"; noteId: string }
  | { type: "move-note-group"; noteId: string; groupId: string | null }
  | { type: "open-guide" }
  | { type: "switch-account"; userId: string }
  | { type: "add-account" }
  | { type: "logout"; scope?: "current" | "all" };

export function hasBlockingEdits(
  selectedNote: Note | null,
  saveStatus: SaveStatus
) {
  return Boolean(
    selectedNote &&
    (saveStatus === "dirty" || saveStatus === "error" || saveStatus === "conflict")
  );
}

/** 앱을 떠나도 되는지. 저장 중이거나 저장되지 않은 변경이 있으면 false. */
export function canLeaveNotesPage(
  selectedNote: Note | null,
  saveStatus: SaveStatus
) {
  return !selectedNote || saveStatus === "saved";
}

export function getTransitionDialogMode(saveStatus: SaveStatus) {
  return saveStatus === "conflict" ? "conflict" : "transition";
}

export function shouldClearSelectedNoteOnGroupSelection(
  groupId: string | null,
  selectedNote: Note | null
) {
  if (!selectedNote) return false;
  if (groupId === TRASH_NOTES_SCOPE_KEY) {
    return selectedNote.deleted_at == null;
  }
  if (selectedNote.deleted_at != null) {
    return true;
  }
  return Boolean(groupId !== null && selectedNote.group_id !== groupId);
}

export function shouldClearSelectedNoteWhenMissingFromGroup(args: {
  selectedNote: Note | null;
  selectedGroupId: string | null;
  notes: Note[];
  notesLoadState: LoadState;
}) {
  if (!args.selectedNote || args.selectedGroupId === null) return false;
  if (args.notesLoadState !== "ready") return false;
  return !args.notes.some((note) => note.id === args.selectedNote!.id);
}

export function getNextMobilePanelAfterGroupSelection(isMobile: boolean) {
  return isMobile ? "notes" : null;
}

export function shouldRevealMobileNotesPanelForGroupSelection(args: {
  isMobile: boolean;
  selectedGroupId: string | null;
  nextGroupId: string | null;
}) {
  return args.isMobile && args.nextGroupId === args.selectedGroupId;
}

export function getNextMobilePanelAfterNoteSelection(isMobile: boolean) {
  return isMobile ? "editor" : null;
}

export function shouldRevealMobileEditorForNoteSelection(args: {
  isMobile: boolean;
  selectedNote: Note | null;
  nextNote: Note;
}) {
  return args.isMobile && args.nextNote.id === args.selectedNote?.id;
}

export function shouldOpenTransitionForGroupSelection(args: {
  selectedGroupId: string | null;
  nextGroupId: string | null;
  selectedNote: Note | null;
  saveStatus: SaveStatus;
}) {
  if (args.nextGroupId === args.selectedGroupId) return false;
  return hasBlockingEdits(args.selectedNote, args.saveStatus);
}

export function shouldOpenTransitionForNoteSelection(args: {
  selectedNote: Note | null;
  nextNote: Note;
  saveStatus: SaveStatus;
}) {
  if (args.nextNote.id === args.selectedNote?.id) return false;
  return hasBlockingEdits(args.selectedNote, args.saveStatus);
}
