/** A bound on a wait the delivery path cannot afford to make open-ended. */

/** The work did not answer in time; it was not stopped, only no longer waited for. */
export class WithinMsTimeout extends Error {
  constructor(what: string, ms: number) {
    super(`${what} exceeded ${ms} ms`)
  }
}

/**
 * Resolve with `work`, or reject with {@link WithinMsTimeout} once `ms` elapsed. The timer never
 * outlives either, and an answer or a failure that comes later is taken here and changes nothing.
 */
export function withinMs<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new WithinMsTimeout(what, ms)), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}
