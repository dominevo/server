/**
 * How long the door waits for somebody else. A read has one bound for everything it asks. A source
 * that hangs on `describe`, which every reader waits for, is not asked again for a while; a slow
 * answer about its items or values costs only the reader who asked.
 */

/** Everything one read asks, together. */
export const SERVICE_READ_TIMEOUT_MS = 5_000
/** The first part of a read, what every addon offers, so that a hung one leaves time for the rest. */
export const SERVICE_ROSTER_TIMEOUT_MS = 2_000
/** An action, once it is allowed. */
export const SERVICE_RUN_TIMEOUT_MS = 10_000
/** How long a source that hung is left alone. */
export const SERVICE_REST_MS = 30_000

export type Waited<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'hung' }

/** The answer of `call`, or that it failed, or that it took more than `ms`. */
export async function waitAtMost<T>(ms: number, call: () => Promise<T>): Promise<Waited<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const hung = new Promise<Waited<T>>((resolve) => {
    timer = setTimeout(() => resolve({ status: 'hung' }), ms)
  })
  const answered = Promise.resolve()
    .then(call)
    .then(
      (value): Waited<T> => ({ status: 'ok', value }),
      (error: unknown): Waited<T> => ({
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    )
  try {
    return await Promise.race([answered, hung])
  } finally {
    clearTimeout(timer)
  }
}

/** One clock for a whole read. */
export interface Deadline {
  /** What is left of it, and no more than `most`. */
  readonly left: (most?: number) => number
}

export function startDeadline(ms: number): Deadline {
  const end = performance.now() + ms
  return { left: (most = ms) => Math.min(most, Math.max(0, end - performance.now())) }
}

/** The sources that hung, and until when each is left alone. */
export class RestingSources {
  private readonly until = new Map<string, number>()

  rest(id: string): void {
    this.until.set(id, performance.now() + SERVICE_REST_MS)
  }

  isResting(id: string): boolean {
    const until = this.until.get(id)
    if (until === undefined) return false
    if (performance.now() < until) return true
    this.until.delete(id)
    return false
  }
}
