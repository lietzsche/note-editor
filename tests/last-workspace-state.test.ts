import { afterEach, describe, expect, it } from "vitest";
import type { Note } from "../src/lib/api";
import { TRASH_NOTES_SCOPE_KEY } from "../src/lib/noteCache";
import {
  getLastWorkspaceStorageKey,
  readLastWorkspaceState,
  sanitizeLastWorkspaceState,
  writeLastWorkspaceState,
} from "../src/lib/lastWorkspaceState";
import { shouldClearSelectedNoteWhenMissingFromGroup } from "../src/lib/notesPageTransitions";

function createNote(id: string, groupId: string | null): Note {
  return {
    id,
    title: id,
    content: "본문",
    group_id: groupId,
    sort_order: 0,
    updated_at: "2026-12-06T00:00:00Z",
  };
}

describe("lastWorkspaceState", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error restore undefined window in node env
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  function installMockStorage() {
    const store = new Map<string, string>();
    globalThis.window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    } as unknown as Window & typeof globalThis;
    return store;
  }

  it("persists and restores last group and note independently per account", () => {
    installMockStorage();

    writeLastWorkspaceState("u1", { groupId: "g-work", noteId: "n-1" });
    writeLastWorkspaceState("u2", { groupId: null, noteId: "n-2" });

    expect(readLastWorkspaceState("u1")).toEqual({ groupId: "g-work", noteId: "n-1" });
    expect(readLastWorkspaceState("u2")).toEqual({ groupId: null, noteId: "n-2" });
    expect(readLastWorkspaceState("u3")).toBeNull();
  });

  it("never overwrites saved workspace with trash scope", () => {
    installMockStorage();

    writeLastWorkspaceState("u1", { groupId: "g-novel", noteId: "n-10" });
    writeLastWorkspaceState("u1", { groupId: TRASH_NOTES_SCOPE_KEY, noteId: "n-trashed" });

    expect(sanitizeLastWorkspaceState({ groupId: TRASH_NOTES_SCOPE_KEY, noteId: "n-trashed" })).toBeNull();
    expect(readLastWorkspaceState("u1")).toEqual({ groupId: "g-novel", noteId: "n-10" });
  });

  it("returns null gracefully when storage contains malformed JSON", () => {
    const store = installMockStorage();
    store.set(getLastWorkspaceStorageKey("u1"), "{not-valid-json");

    expect(readLastWorkspaceState("u1")).toBeNull();
  });
});

describe("shouldClearSelectedNoteWhenMissingFromGroup", () => {
  const noteInGroup = createNote("n1", "g1");

  it("does not clear the selected note while notes are loading or refreshing even if notes is empty", () => {
    for (const notesLoadState of ["idle", "loading", "refreshing", "error"] as const) {
      expect(
        shouldClearSelectedNoteWhenMissingFromGroup({
          selectedNote: noteInGroup,
          selectedGroupId: "g1",
          notes: [],
          notesLoadState,
        })
      ).toBe(false);
    }
  });

  it("does not clear when viewing all notes (selectedGroupId === null)", () => {
    expect(
      shouldClearSelectedNoteWhenMissingFromGroup({
        selectedNote: noteInGroup,
        selectedGroupId: null,
        notes: [],
        notesLoadState: "ready",
      })
    ).toBe(false);
  });

  it("clears only when notesLoadState is ready and the note is genuinely absent from the group", () => {
    expect(
      shouldClearSelectedNoteWhenMissingFromGroup({
        selectedNote: noteInGroup,
        selectedGroupId: "g1",
        notes: [noteInGroup],
        notesLoadState: "ready",
      })
    ).toBe(false);

    expect(
      shouldClearSelectedNoteWhenMissingFromGroup({
        selectedNote: noteInGroup,
        selectedGroupId: "g1",
        notes: [createNote("n2", "g1")],
        notesLoadState: "ready",
      })
    ).toBe(true);
  });
});
