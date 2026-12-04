/**
 * media-trickplay — the pure part of the scrub thumbnail: the WebVTT index the hub serves
 * (`sprite-N.jpg#xywh=x,y,w,h` per interval), the cue under a position, where a tile sits inside
 * its sprite sheet, and the position a finger on the seek bar means.
 */
export interface TrickplayCue {
  readonly startMs: number
  readonly endMs: number
  /** The sprite sheet's file name, beside the index. */
  readonly sprite: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** "00:01:02.500" or "01:02.500" in ms; `null` when it is neither. */
export function parseVttTime(text: string): number | null {
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(text.trim())
  if (m === null) return null
  const hours = Number(m[1] ?? 0)
  const minutes = Number(m[2])
  const seconds = Number(m[3])
  const millis = Number((m[4] ?? '0').padEnd(3, '0'))
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis
}

/** The cues of a trickplay `index.vtt`, in file order; a malformed block is skipped. */
export function parseTrickplayVtt(text: string): readonly TrickplayCue[] {
  const cues: TrickplayCue[] = []
  const lines = text.replace(/\r/g, '').split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const timing = /^(\S+)\s+-->\s+(\S+)/.exec(lines[i] ?? '')
    if (timing === null) continue
    const startMs = parseVttTime(timing[1] ?? '')
    const endMs = parseVttTime(timing[2] ?? '')
    const target = /^(.+?)#xywh=(\d+),(\d+),(\d+),(\d+)\s*$/.exec((lines[i + 1] ?? '').trim())
    if (startMs === null || endMs === null || target === null) continue
    cues.push({
      startMs,
      endMs,
      sprite: target[1] ?? '',
      x: Number(target[2]),
      y: Number(target[3]),
      width: Number(target[4]),
      height: Number(target[5]),
    })
  }
  return cues
}

/** The cue covering `positionMs` (the last cue for a position past the end); `null` with no cues. */
export function cueAt(cues: readonly TrickplayCue[], positionMs: number): TrickplayCue | null {
  if (cues.length === 0) return null
  let lo = 0
  let hi = cues.length - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if ((cues[mid]?.startMs ?? 0) <= positionMs) lo = mid
    else hi = mid - 1
  }
  return cues[lo] ?? null
}

export interface TileRect {
  /** The visible window, scaled to the requested width. */
  readonly width: number
  readonly height: number
  /** The whole sprite sheet at the same scale, and where it is placed so the tile shows in the window. */
  readonly sheetWidth: number
  readonly sheetHeight: number
  readonly left: number
  readonly top: number
}

/**
 * Where a cue's tile sits in its sheet, scaled so the tile is `displayWidth` wide. The sheet's size is
 * the extent of the cues that share it (the hub packs the tiles without gaps).
 */
export function tileRect(
  cue: TrickplayCue,
  cues: readonly TrickplayCue[],
  displayWidth: number,
): TileRect {
  let sheetW = cue.x + cue.width
  let sheetH = cue.y + cue.height
  for (const other of cues) {
    if (other.sprite !== cue.sprite) continue
    sheetW = Math.max(sheetW, other.x + other.width)
    sheetH = Math.max(sheetH, other.y + other.height)
  }
  const scale = cue.width > 0 ? displayWidth / cue.width : 1
  return {
    width: displayWidth,
    height: Math.round(cue.height * scale),
    sheetWidth: Math.round(sheetW * scale),
    sheetHeight: Math.round(sheetH * scale),
    // `+ 0` turns a negative zero into 0
    left: Math.round(-cue.x * scale) + 0,
    top: Math.round(-cue.y * scale) + 0,
  }
}

/** The folder of the index's path, with the trailing slash; sprites are named relative to it. */
export function trickplayFolder(indexPath: string): string {
  const cut = indexPath.lastIndexOf('/')
  return cut < 0 ? '' : indexPath.slice(0, cut + 1)
}

/** The hub-relative path of a sprite sheet named in the index at `indexPath`. */
export function spritePath(indexPath: string, sprite: string): string {
  if (/^https?:\/\//i.test(sprite) || sprite.startsWith('/')) return sprite
  return `${trickplayFolder(indexPath)}${sprite}`
}

/** The position a horizontal touch at `x` on a bar `width` wide means, clamped to the file. */
export function scrubPositionMs(x: number, width: number, durationMs: number): number {
  if (width <= 0 || durationMs <= 0) return 0
  return Math.round(Math.min(1, Math.max(0, x / width)) * durationMs)
}
