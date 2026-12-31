/** `work`, or a rejection once `ms` have passed. The work itself is not cancelled. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
    limit.unref?.()
    work.then(
      (value) => {
        clearTimeout(limit)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(limit)
        reject(error)
      },
    )
  })
}
