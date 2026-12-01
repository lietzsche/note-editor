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

export type TouchPoint = {
  x: number;
  y: number;
};

export function resolvePreviewSwipeDirection(
  start: TouchPoint,
  end: TouchPoint,
  options?: { minDistancePx?: number; maxVerticalRatio?: number }
): "prev" | "next" | null {
  const minDistancePx = options?.minDistancePx ?? 56;
  const maxVerticalRatio = options?.maxVerticalRatio ?? 0.65;

  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);

  if (absX < minDistancePx) return null;
  if (absY > absX * maxVerticalRatio) return null;

  return deltaX < 0 ? "next" : "prev";
}

export function isInsideHorizontallyScrollable(
  target: EventTarget | null,
  boundary: HTMLElement | null
): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) {
    return false;
  }

  let current: HTMLElement | null = target;
  while (current && current !== boundary) {
    if (current.scrollWidth > current.clientWidth + 2) {
      const style = window.getComputedStyle(current);
      if (style.overflowX === "auto" || style.overflowX === "scroll") {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
}
