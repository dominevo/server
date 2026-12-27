/**
 * A limit on every call the timed-summary engine makes to its source (D1291): one that never answers
 * must not stop the other rules.
 *
 * A call over its limit fails for the caller but still runs: it cannot be taken back. Until it ends
 * the same call is not started again beside itself; asking for it fails at once, with the same words.
 *
 * A read that changes nothing may be started again beside a hung one, after ten limits: otherwise one
 * lost answer would stop it until the process restarts.
 */

/** After how many limits a hung read is forgotten. */
const FORGET_AFTER_LIMITS = 10

/** The call may still take effect: nothing is known about it but that it did not answer in time. */
export class UnansweredCallError extends Error {
  override readonly name = 'UnansweredCallError'

  constructor(what: string, limitMs: number) {
    super(`${what} did not answer within ${String(limitMs / 1000)} s`)
  }
}

interface HungCall {
  readonly error: UnansweredCallError
  /** On the clock of `performance.now()`. */
  readonly startedMs: number
}

export class BoundedCalls {
  /** The calls over their limit that have not ended yet. */
  private readonly unanswered = new Map<string, HungCall>()
  /** The reads started again since they last answered: each is said once. */
  private readonly startedAgain = new Set<string>()

  constructor(
    private readonly limitMs: number,
    private readonly onStartedAgain: (what: string) => void,
  ) {}

  /** A call that changes nothing, the same for every rule. */
  async read<T>(what: string, start: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([what])
    const hung = this.unanswered.get(key)
    if (
      hung !== undefined &&
      performance.now() - hung.startedMs >= FORGET_AFTER_LIMITS * this.limitMs
    ) {
      this.unanswered.delete(key)
      if (!this.startedAgain.has(key)) this.onStartedAgain(what)
      this.startedAgain.add(key)
    }
    const answer = await this.call(what, [], start)
    this.startedAgain.delete(key)
    return answer
  }

  /** @param of What tells this call from others of the same name: the rule, the window. */
  async call<T>(what: string, of: readonly string[], start: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([what, ...of])
    const hung = this.unanswered.get(key)
    if (hung !== undefined) throw hung.error
    const startedMs = performance.now()
    const running = start()
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new UnansweredCallError(what, this.limitMs)
        const hungNow: HungCall = { error, startedMs }
        this.unanswered.set(key, hungNow)
        const ended = (): void => {
          // One that was forgotten must not clear the call that took its place.
          if (this.unanswered.get(key) === hungNow) this.unanswered.delete(key)
        }
        running.then(ended, ended)
        reject(error)
      }, this.limitMs)
      // It must not keep a process alive that is stopping.
      timer.unref?.()
    })
    try {
      return await Promise.race([running, limit])
    } finally {
      clearTimeout(timer)
    }
  }
}
