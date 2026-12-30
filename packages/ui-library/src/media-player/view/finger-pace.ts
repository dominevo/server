/** The positions of a finger: the newest of a frame goes out, the others were never needed. */

/** @returns takes it back. */
export type NextFrame = (run: () => void) => () => void

export const nextFrame: NextFrame = (run) => {
  const request = requestAnimationFrame(run)
  return () => cancelAnimationFrame(request)
}

export class FingerPace<T> {
  private newest: { readonly position: T } | null = null
  private cancel: (() => void) | null = null

  constructor(
    private readonly send: (position: T) => void,
    private readonly inNextFrame: NextFrame,
  ) {}

  take(position: T): void {
    if (this.cancel !== null) {
      this.newest = { position }
      return
    }
    this.waits()
    this.send(position)
  }

  /** What was not sent is not wanted any more. */
  forget(): void {
    this.cancel?.()
    this.cancel = null
    this.newest = null
  }

  private waits(): void {
    this.cancel = this.inNextFrame(() => {
      this.cancel = null
      const { newest } = this
      this.newest = null
      if (newest !== null) this.take(newest.position)
    })
  }
}
