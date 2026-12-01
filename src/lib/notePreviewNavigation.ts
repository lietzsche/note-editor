import type { Note } from "./api";

export type PreviewAdjacentNotes = {
  currentIndex: number;
  totalCount: number;
  prevNote: Note | null;
  nextNote: Note | null;
};

export function getAdjacentNotes(
  notes: readonly Note[],
  selectedNoteId: string | null
): PreviewAdjacentNotes {
  if (!selectedNoteId || notes.length === 0) {
    return {
      currentIndex: -1,
      totalCount: notes.length,
      prevNote: null,
      nextNote: null,
    };
  }

  const currentIndex = notes.findIndex((note) => note.id === selectedNoteId);
  if (currentIndex === -1) {
    return {
      currentIndex: -1,
      totalCount: notes.length,
      prevNote: null,
      nextNote: null,
    };
  }

  return {
    currentIndex,
    totalCount: notes.length,
    prevNote: currentIndex > 0 ? notes[currentIndex - 1] : null,
    nextNote: currentIndex < notes.length - 1 ? notes[currentIndex + 1] : null,
  };
}

export function getPreviewKeyboardDirection(
  event: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "key">
): "prev" | "next" | null {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return null;
  }

  if (event.key === "ArrowLeft") return "prev";
  if (event.key === "ArrowRight") return "next";
  return null;
}
