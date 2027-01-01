/**
 * media-player-gestures — the pure part of the player's touch layer: which
 * third of the screen a tap landed in, how a single tap is told apart from a
 * double tap, which drag is the volume or the brightness, and where a finger held
 * on a side of the picture takes the film.
 */

/** A second tap inside this window makes a double tap; a single tap waits this long. */
export const DOUBLE_TAP_MS = 280
/** A move shorter than this is a tap, not a swipe. */
export const SWIPE_SLOP_PX = 8

export type TapZone = 'left' | 'centre' | 'right'

/** The third of the screen an x position falls in; the centre until the width is known. */
export function tapZone(x: number, width: number): TapZone {
  if (width <= 0) return 'centre'
  if (x < width / 3) return 'left'
  if (x > (width * 2) / 3) return 'right'
  return 'centre'
}

export type SeekDirection = -1 | 1

export interface TapResolverOptions {
  /** A tap that was not the first half of a double tap. */
  readonly onSingle: () => void
  /** A double tap (or a tap that continues one) on the left (-1) or right (+1) third. */
  readonly onSeek: (direction: SeekDirection) => void
  /**
   * A pointer (a computer): two taps anywhere are one double, and no tap seeks. Absent on a touch
   * screen, where a double tap on a side third seeks.
   */
  readonly onDouble?: () => void
  readonly windowMs?: number
}

export interface TapResolver {
  tap: (x: number, width: number) => void
  cancel: () => void
}

/**
 * Tells a single tap from a double tap. A tap waits one window for a partner:
 * a second tap on the same side third is a seek, anything else (taps on
 * different thirds included) is one single tap. While a seek streak is alive every further tap on that side seeks again.
 * Two taps in the centre toggle once.
 */
export function createTapResolver({
  onSingle,
  onSeek,
  onDouble,
  windowMs = DOUBLE_TAP_MS,
}: TapResolverOptions): TapResolver {
  let pending: ReturnType<typeof setTimeout> | null = null
  let pendingZone: TapZone | null = null
  let streak: ReturnType<typeof setTimeout> | null = null
  let streakZone: TapZone | null = null

  const clearPending = (): void => {
    if (pending !== null) clearTimeout(pending)
    pending = null
    pendingZone = null
  }
  const clearStreak = (): void => {
    if (streak !== null) clearTimeout(streak)
    streak = null
    streakZone = null
  }
  const seek = (zone: 'left' | 'right'): void => {
    clearPending()
    streakZone = zone
    if (streak !== null) clearTimeout(streak)
    streak = setTimeout(clearStreak, windowMs)
    onSeek(zone === 'left' ? -1 : 1)
  }

  return {
    tap: (x, width) => {
      if (onDouble !== undefined) {
        if (pending !== null) {
          clearPending()
          onDouble()
          return
        }
        pending = setTimeout(() => {
          pending = null
          onSingle()
        }, windowMs)
        return
      }
      const zone = tapZone(x, width)
      if (zone !== 'centre' && (streakZone === zone || pendingZone === zone)) {
        seek(zone)
        return
      }
      // Anything else ends a streak and may be the start of a double tap.
      clearStreak()
      if (pending !== null) clearTimeout(pending)
      pendingZone = zone
      pending = setTimeout(() => {
        pending = null
        pendingZone = null
        onSingle()
      }, windowMs)
    },
    cancel: () => {
      clearPending()
      clearStreak()
    },
  }
}

/** The volume swipe starts within this much of the right edge, plus the safe-area inset. */
export const VOLUME_EDGE_PX = 66
/** The share of the width, centred, where a brightness swipe starts. */
export const BRIGHTNESS_ZONE_SHARE = 0.46
/** The brightness zone reaches this far below the safe area. */
export const BRIGHTNESS_ZONE_HEIGHT_PX = 50

export type SwipeKind = 'volume' | 'brightness'

export interface SwipeStart {
  readonly startX: number
  readonly startY: number
  /** The width of the surface. */
  readonly width: number
  readonly dx: number
  readonly dy: number
  /** The safe-area insets at the top and at the right. */
  readonly insetTop: number
  readonly insetRight: number
  /** Which swipes exist now: a swipe that is not offered is no swipe at all. */
  readonly volume: boolean
  readonly brightness: boolean
}

/** The width of the brightness zone, which is also the drag that covers the whole range. */
export function brightnessSpan(width: number): number {
  return width * BRIGHTNESS_ZONE_SHARE
}

/**
 * Which swipe a drag is, decided by where it began and which way it moves; `null` while it is
 * neither. A sideways drag from the top centre is the brightness, a vertical one from the right
 * edge is the volume.
 */
export function swipeKind(start: SwipeStart): SwipeKind | null {
  const { startX, startY, width, dx, dy } = start
  if (width <= 0) return null
  const across = Math.abs(dx)
  const along = Math.abs(dy)
  if (
    start.brightness &&
    across >= SWIPE_SLOP_PX &&
    across > along &&
    Math.abs(startX - width / 2) <= brightnessSpan(width) / 2 &&
    startY <= start.insetTop + BRIGHTNESS_ZONE_HEIGHT_PX
  )
    return 'brightness'
  if (
    start.volume &&
    along >= SWIPE_SLOP_PX &&
    along > across &&
    startX >= width - VOLUME_EDGE_PX - start.insetRight
  )
    return 'volume'
  return null
}

/** The level after dragging `dy` px (negative is up) over a surface `height` px tall: the full height is the full range. */
export function volumeAfterDrag(start: number, dy: number, height: number): number {
  if (height <= 0) return start
  return clampLevel(start - dy / height)
}

export function clampLevel(level: number): number {
  return Math.min(1, Math.max(0, level))
}

/** A finger that stays down this long without moving is a hold. */
export const HOLD_DELAY_MS = 500
/** While it is held the target moves once in this long… */
export const HOLD_TICK_MS = 1_000
/** …by this much of the film. */
export const HOLD_STEP_MS = 10_000
/** A hold stops this far before the end: reaching it must not be the end of the file. */
export const HOLD_END_GUARD_MS = 10_000
/** A hold never starts this close to the left edge, where the app's side handle is taken. */
export const HOLD_EDGE_GUARD_PX = 28

/** Where a tap landed on the surface. */
export interface TapPoint {
  readonly x: number
  readonly y: number
}

/** A band of the surface, top to bottom. */
export interface SurfaceBand {
  readonly top: number
  readonly bottom: number
}

/** Whether a place is inside a band of the surface; always when the band is the whole of it. */
export function inBand(y: number, band: SurfaceBand | null): boolean {
  return band === null || (y >= band.top && y <= band.bottom)
}

export interface HoldStart {
  readonly x: number
  readonly y: number
  /** The width of the surface. */
  readonly width: number
  /** Where the picture is on the surface, top to bottom; `null` when it covers it. */
  readonly band: SurfaceBand | null
  readonly insetLeft: number
}

/**
 * The way a finger held at this place moves the film: back on the left third of the picture,
 * forward on the right third, and not at all in the middle, beside the picture or on the strip at
 * the left edge.
 */
export function holdDirection(start: HoldStart): SeekDirection | null {
  const { x, y, width, band } = start
  if (!inBand(y, band)) return null
  if (x < start.insetLeft + HOLD_EDGE_GUARD_PX) return null
  const zone = tapZone(x, width)
  if (zone === 'centre') return null
  return zone === 'left' ? -1 : 1
}

/** How many steps a hold has made after this long: one at once, one more each second. */
export function holdSteps(heldMs: number): number {
  return 1 + Math.floor(Math.max(0, heldMs) / HOLD_TICK_MS)
}

export interface HoldPlace {
  readonly startMs: number
  readonly direction: SeekDirection
  readonly steps: number
  /** 0 while the length is not known: forward is then not bounded. */
  readonly durationMs: number
}

/** Where the film would go on release: never before its start, never into its last seconds. */
export function holdTarget({ startMs, direction, steps, durationMs }: HoldPlace): number {
  const wanted = startMs + direction * steps * HOLD_STEP_MS
  if (direction === -1) return Math.max(0, wanted)
  if (durationMs <= 0) return wanted
  // Already inside the guard: forward has nowhere to go, and never goes back.
  return Math.max(startMs, Math.min(wanted, durationMs - HOLD_END_GUARD_MS))
}

/** The seconds a hold has moved, signed: what the hint says ("+40 s"). */
export function holdSeconds(startMs: number, targetMs: number): number {
  return Math.round((targetMs - startMs) / 1000)
}

/** The way a hold went; none when it went nowhere. */
export type HoldSign = '+' | '-' | ''

export interface HoldAmount {
  readonly sign: HoldSign
  /** Never negative: the sign says the way. */
  readonly seconds: number
}

/** What the hint of a hold says: the way and the seconds. A hold that moved nothing has no way. */
export function holdAmount(startMs: number, targetMs: number): HoldAmount {
  const seconds = holdSeconds(startMs, targetMs)
  return { sign: seconds > 0 ? '+' : seconds < 0 ? '-' : '', seconds: Math.abs(seconds) }
}

/**
 * The end a hold stops short of: the file's, or the start of its credits where the next episode
 * starts by itself over them. Holding forward must never be what starts the next one.
 */
export function holdEnd(durationMs: number, creditsStartMs: number | null): number {
  if (durationMs <= 0 || creditsStartMs === null) return Math.max(0, durationMs)
  return Math.min(durationMs, Math.max(0, creditsStartMs))
}

/** Where the film is, and how long it is (0 while unknown). */
export interface SeekablePlace {
  readonly positionMs: number
  readonly durationMs: number
}

/** Where the credits of a file start. */
export interface CreditsStart {
  readonly startSec: number
}

/** Where a hold starts, and the end it stops short of; the credits only where the next episode starts over them. */
export function holdPlace(now: SeekablePlace, credits: CreditsStart | null): SeekablePlace {
  return {
    positionMs: now.positionMs,
    durationMs: holdEnd(now.durationMs, credits === null ? null : credits.startSec * 1000),
  }
}
