/**
 * media-chapters — the pure part of the player's chapters: where the ticks sit on the seek bar, which
 * chapter a position falls in, and the name shown for it.
 */
export interface PlayerChapter {
  readonly startSec: number
  readonly endSec: number
  readonly title: string | null
}

/**
 * The tick positions on the seek bar as fractions of the duration, ascending and without duplicates.
 * The first chapter starts the file and the end is the bar's own end, so neither draws a tick.
 */
export function chapterTicks(
  chapters: readonly PlayerChapter[],
  durationMs: number,
): readonly number[] {
  if (durationMs <= 0) return []
  const out: number[] = []
  for (const chapter of chapters) {
    const fraction = (chapter.startSec * 1000) / durationMs
    if (fraction <= 0 || fraction >= 1) continue
    if (out.length > 0 && out[out.length - 1] === fraction) continue
    out.push(fraction)
  }
  return out.sort((a, b) => a - b)
}

/** The index of the chapter holding `positionMs`: the last one that has started, `-1` before the first or past its end. */
export function chapterIndexAt(chapters: readonly PlayerChapter[], positionMs: number): number {
  let found = -1
  chapters.forEach((chapter, index) => {
    if (chapter.startSec * 1000 <= positionMs) found = index
  })
  const chapter = found >= 0 ? chapters[found] : undefined
  if (chapter === undefined) return -1
  return positionMs >= chapter.endSec * 1000 && found === chapters.length - 1 ? -1 : found
}

/** The chapter's own title, or the fallback with its 1-based number. */
export function chapterName(
  chapters: readonly PlayerChapter[],
  index: number,
  fallback: (n: number) => string,
): string | null {
  const chapter = chapters[index]
  if (chapter === undefined) return null
  const title = chapter.title?.trim() ?? ''
  return title.length > 0 ? title : fallback(index + 1)
}
