import type { Note } from "../lib/api";

export interface PreviewChapterNavProps {
  currentIndex: number;
  totalCount: number;
  prevNote: Note | null;
  nextNote: Note | null;
  onSelectNote: (note: Note) => void;
}

function getNoteDisplayTitle(note: Note): string {
  const trimmed = note.title.trim();
  return trimmed || "제목 없음";
}

export function PreviewChapterNav({
  currentIndex,
  totalCount,
  prevNote,
  nextNote,
  onSelectNote,
}: PreviewChapterNavProps) {
  if (totalCount <= 1 || currentIndex < 0) {
    return null;
  }

  return (
    <nav className="preview-chapter-nav" aria-label="이전편 및 다음편 이동">
      <div className="preview-chapter-nav__meta" aria-label={`전체 ${totalCount}편 중 ${currentIndex + 1}번째`}>
        {currentIndex + 1} / {totalCount}
      </div>

      <div className="preview-chapter-nav__grid">
        {prevNote ? (
          <button
            type="button"
            className="preview-chapter-nav__btn preview-chapter-nav__btn--prev"
            onClick={() => onSelectNote(prevNote)}
            title={`이전편: ${getNoteDisplayTitle(prevNote)} (Alt + ←)`}
            aria-label={`이전편: ${getNoteDisplayTitle(prevNote)}`}
          >
            <span className="preview-chapter-nav__dir">← 이전편</span>
            <span className="preview-chapter-nav__title">
              {getNoteDisplayTitle(prevNote)}
            </span>
          </button>
        ) : (
          <div className="preview-chapter-nav__empty" aria-disabled="true">
            <span className="preview-chapter-nav__dir">← 이전편</span>
            <span className="preview-chapter-nav__emptyText">첫 번째 글입니다</span>
          </div>
        )}

        {nextNote ? (
          <button
            type="button"
            className="preview-chapter-nav__btn preview-chapter-nav__btn--next"
            onClick={() => onSelectNote(nextNote)}
            title={`다음편: ${getNoteDisplayTitle(nextNote)} (Alt + →)`}
            aria-label={`다음편: ${getNoteDisplayTitle(nextNote)}`}
          >
            <span className="preview-chapter-nav__dir">다음편 →</span>
            <span className="preview-chapter-nav__title">
              {getNoteDisplayTitle(nextNote)}
            </span>
          </button>
        ) : (
          <div
            className="preview-chapter-nav__empty preview-chapter-nav__empty--end"
            aria-disabled="true"
          >
            <span className="preview-chapter-nav__dir">다음편 →</span>
            <span className="preview-chapter-nav__emptyText">마지막 글입니다</span>
          </div>
        )}
      </div>
    </nav>
  );
}
