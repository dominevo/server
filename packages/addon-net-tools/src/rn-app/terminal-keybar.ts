/**
 * terminal-keybar — where the key row and the terminal's bottom edge sit relative to the soft keyboard.
 * The keyboard overlays the screen, so the terminal column keeps `bottomInset` of padding: the key row then
 * ends exactly at the keyboard's top edge and the page above it shrinks (and refits) to keep the cursor in
 * view. Pure: the screen feeds in what the platform reports.
 */
export interface KeyBarPlacement {
  /** Height of the soft keyboard over the window, 0 when closed. */
  readonly keyboardHeight: number
  /** The device's bottom safe-area inset (home indicator). */
  readonly safeAreaBottom: number
  /** Space between the bottom of the terminal column and the bottom of the window (a tab bar the shell draws). */
  readonly bottomGap: number
}

/**
 * Open: lift by the keyboard minus what already lies below the column. Closed: only the part of the
 * safe area the shell chrome below does not already cover.
 */
export function keyBarBottomInset(placement: KeyBarPlacement): number {
  const gap = Math.max(0, placement.bottomGap)
  if (placement.keyboardHeight > 0) return Math.max(0, placement.keyboardHeight - gap)
  return Math.max(0, placement.safeAreaBottom - gap)
}
