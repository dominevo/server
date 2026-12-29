/**
 * One reading of a slow source for many requests: a public route must not make a read of its own for
 * each of them, nor wait for a read that does not end, nor go on with an answer that is too old.
 */
export interface BoundedReaderOptions<T> {
  /** `null`: the source has no answer now. */
  readonly read: () => Promise<T | null>
  /** How long one answer serves before the next read. */
  readonly ttlMs: number
  /** The same, after a read that gave none. */
  readonly retryMs: number
  /** How old an answer may get while later reads give none. */
  readonly maxAgeMs: number
  /** How long a caller waits for a read. */
  readonly timeoutMs: number
  /** A clock that only goes forward. */
  readonly now: () => number
  readonly onError: (error: unknown) => void
}

async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${timeoutMs} ms`)), timeoutMs)
  })
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export interface BoundedReader<T> {
  /**
   * An answer younger than `ttlMs`, after the read that is due or runs. `null` when that read gave
   * none: an older answer does not stand in for it.
   */
  fresh(): Promise<T | null>
  /** The last answer younger than `maxAgeMs`, at once. A read that is due starts behind it. */
  latest(): T | null
}

export function createBoundedReader<T>(options: BoundedReaderOptions<T>): BoundedReader<T> {
  const { now } = options
  let last: { readonly value: T; readonly at: number } | null = null
  let nextReadAt = Number.NEGATIVE_INFINITY
  let inFlight: Promise<void> | null = null

  const read = async (): Promise<void> => {
    const at = now()
    nextReadAt = at + options.retryMs
    try {
      const value = await withTimeout(options.read(), options.timeoutMs)
      if (value === null) return
      last = { value, at }
      nextReadAt = at + options.ttlMs
    } catch (error: unknown) {
      options.onError(error)
    }
  }

  const startWhenDue = (): void => {
    if (inFlight !== null || now() < nextReadAt) return
    inFlight = read().finally(() => {
      inFlight = null
    })
  }
  const youngerThan = (ageMs: number): T | null =>
    last !== null && now() - last.at < ageMs ? last.value : null
  return {
    latest: () => {
      startWhenDue()
      return youngerThan(options.maxAgeMs)
    },
    fresh: async () => {
      startWhenDue()
      if (inFlight !== null) await inFlight
      return youngerThan(options.ttlMs)
    },
  }
}
