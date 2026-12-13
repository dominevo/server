/**
 * terminal-keybar — where the key row and the terminal's bottom edge sit relative to the soft keyboard.
 * The terminal column keeps `bottomInset` of padding: the key row then ends exactly at the keyboard's top
 * edge and the page above it shrinks (and refits) to keep the cursor in view. Pure: the screen feeds in what
 * the platform reports. Whether the OS also resized the window is measured, never assumed (Android with
 * edge-to-edge does not, iOS never does): the lift only covers what the window did not already give up.
 */
export interface KeyBarPlacement {
  /** Height of the soft keyboard, 0 when closed. */
  readonly keyboardHeight: number
  /** The device's bottom safe-area inset (home indicator). */
  readonly safeAreaBottom: number
  /** Space between the bottom of the terminal column and the bottom of the window (a tab bar the shell draws); `null` until measured. */
  readonly bottomGap: number | null
  /** How much the window shrank since the keyboard was last hidden; see `windowShrink`. */
  readonly windowShrink: number
}

export interface WindowSize {
  readonly w: number
  readonly h: number
}

/**
 * The window height lost to the keyboard: 0 when the OS did not resize it. Only a change of height at the
 * same width counts; a changed width is a rotation, whose height change is not the keyboard's, so it counts
 * as 0 until the keyboard hides and the baseline is taken again.
 */
export function windowShrink(sizes: {
  readonly hidden: WindowSize
  readonly current: WindowSize
}): number {
  if (sizes.hidden.w !== sizes.current.w) return 0
  return Math.max(0, sizes.hidden.h - sizes.current.h)
}

/**
 * Open: lift by the keyboard minus what the window already gave up and what lies below the column.
 * Closed: only the part of the safe area the shell chrome below does not already cover; nothing until the
 * gap is measured, so the first frame does not jump.
 */
export function keyBarBottomInset(placement: KeyBarPlacement): number {
  const gap = Math.max(0, placement.bottomGap ?? 0)
  if (placement.keyboardHeight > 0)
    return Math.max(0, placement.keyboardHeight - Math.max(0, placement.windowShrink) - gap)
  if (placement.bottomGap === null) return 0
  return Math.max(0, placement.safeAreaBottom - gap)
}
