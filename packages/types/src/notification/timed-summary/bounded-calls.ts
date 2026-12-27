/**
 * A limit on every call the timed-summary engine makes to its source (D1291): one that never answers
 * must not stop the other rules.
 *
 * A call over its limit fails for the caller but still runs: it cannot be taken back. Until it ends
 * the same call is not started again beside itself; asking for it fails at once, with the same words.
 */

/** The call may still take effect: nothing is known about it but that it did not answer in time. */
export class UnansweredCallError extends Error {
  override readonly name = 'UnansweredCallError'

  constructor(what: string, limitMs: number) {
    super(`${what} did not answer within ${String(limitMs / 1000)} s`)
  }
}

export class BoundedCalls {
  /** The calls over their limit that have not ended yet. */
  private readonly unanswered = new Map<string, UnansweredCallError>()

  constructor(private readonly limitMs: number) {}

  /** @param of What tells this call from others of the same name: the rule, the window. */
  async call<T>(what: string, of: readonly string[], start: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([what, ...of])
    const hung = this.unanswered.get(key)
    if (hung !== undefined) throw hung
    const running = start()
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new UnansweredCallError(what, this.limitMs)
        this.unanswered.set(key, error)
        const ended = (): void => {
          this.unanswered.delete(key)
        }
        running.then(ended, ended)
        reject(error)
      }, this.limitMs)
    })
    try {
      return await Promise.race([running, limit])
    } finally {
      clearTimeout(timer)
    }
  }
}
