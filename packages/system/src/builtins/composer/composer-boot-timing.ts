/**
 * Where the time of a composer start goes: from ready to the first apply, the
 * first read of its own rows, and the first declaration of them. One line each,
 * once per composer.
 */
import type { IScopedLogger } from '@dominevo/types'

export class ComposerBootTiming {
  private readonly readyAt: number
  private applied = false

  constructor(
    private readonly logger: IScopedLogger,
    private readonly now: () => number,
  ) {
    this.readyAt = now()
  }

  applyReceived(): void {
    if (this.applied) return
    this.applied = true
    this.report('composer boot: first apply received', this.readyAt)
  }

  /** `work`, with its first call timed, whether it answers or throws. */
  timedOnce<A extends readonly unknown[], R>(
    message: string,
    work: (...args: A) => Promise<R>,
  ): (...args: A) => Promise<R> {
    let timed = false
    return async (...args: A): Promise<R> => {
      if (timed) return work(...args)
      timed = true
      const startedAt = this.now()
      try {
        return await work(...args)
      } finally {
        this.report(message, startedAt)
      }
    }
  }

  private report(message: string, since: number): void {
    this.logger.info(message, { meta: { ms: this.now() - since } })
  }
}
