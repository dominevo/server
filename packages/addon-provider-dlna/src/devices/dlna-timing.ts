export interface DlnaTiming {
  /** Between readings while a film is being started. */
  readonly startingMs: number
  /** Between readings while something plays. */
  readonly activeMs: number
  /** Between tries while a renderer that was there does not answer. */
  readonly missingMs: number
  /** Silent this long, a renderer reads as off. */
  readonly offAfterMs: number
  /** How long the renderer has to begin playing a film it was handed. */
  readonly playWaitMs: number
  /** How long it has to arrive at the start position after it took the seek. */
  readonly seekWaitMs: number
}

export const DLNA_TIMING: DlnaTiming = {
  startingMs: 1_000,
  activeMs: 2_000,
  missingMs: 5_000,
  offAfterMs: 15_000,
  playWaitMs: 25_000,
  seekWaitMs: 15_000,
}
