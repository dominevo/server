/**
 * media-subtitle-box — where the text goes and how big it is: on the picture as it lies in the
 * window (letterboxed, never stretched), clear of the safe area and of what covers the foot.
 */
export interface Size {
  readonly width: number
  readonly height: number
}

export interface Rect extends Size {
  readonly left: number
  readonly top: number
}

/**
 * Where the picture lies in the window (the whole window while its size is not known), less what a
 * panel of `panelWidth` at the right covers: the picture does not move, the text keeps to what is free.
 */
export function pictureRect(window: Size, video: Size | null, panelWidth: number): Rect {
  const rect = containRect(window, video)
  if (panelWidth <= 0) return rect
  const free = Math.max(0, window.width - panelWidth - rect.left)
  return { ...rect, width: Math.min(rect.width, free) }
}

function containRect(area: Size, video: Size | null): Rect {
  if (video === null || video.width <= 0 || video.height <= 0) return { left: 0, top: 0, ...area }
  const scale = Math.min(area.width / video.width, area.height / video.height)
  const width = video.width * scale
  const height = video.height * scale
  return { left: (area.width - width) / 2, top: (area.height - height) / 2, width, height }
}

/** Points left between the text and the safe area, and between it and what covers the foot. */
const SAFE_GAP = 4
const COVER_GAP = 8

export interface BottomInput {
  readonly window: Size
  readonly rect: Rect
  /** Percent of the picture's height. */
  readonly height: number
  readonly safeBottom: number
  /** How much of the window's foot is covered (a sheet). */
  readonly reserved: number
}

/** How far from the window's foot the text ends. */
export function subtitleBottom({
  window,
  rect,
  height,
  safeBottom,
  reserved,
}: BottomInput): number {
  const below = window.height - (rect.top + rect.height)
  return Math.max(below + (rect.height * height) / 100, safeBottom + SAFE_GAP, reserved + COVER_GAP)
}

const FONT_OF_HEIGHT = 0.055
const FONT_MIN = 16
const FONT_MAX = 40

export function subtitleFontSize(pictureHeight: number, sizePercent: number): number {
  const base = Math.min(FONT_MAX, Math.max(FONT_MIN, pictureHeight * FONT_OF_HEIGHT))
  return (base * sizePercent) / 100
}
