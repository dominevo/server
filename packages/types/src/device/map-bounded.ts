/**
 * `work` over `items`, at most `limit` at once, results in the order of `items`.
 * It ends only after every started item ended. When one throws, no new item is
 * started and the first error is thrown.
 */
export async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<readonly R[]> {
  const results: Array<{ readonly index: number; readonly value: R }> = []
  const errors: unknown[] = []
  // One iterator shared by the workers: each item is taken once.
  const queue = items.entries()
  const worker = async (): Promise<void> => {
    while (errors.length === 0) {
      const taken = queue.next()
      if (taken.done === true) return
      const [index, item] = taken.value
      try {
        results.push({ index, value: await work(item) })
      } catch (error: unknown) {
        errors.push(error)
      }
    }
  }
  const workers = Math.max(1, Math.min(limit, items.length))
  await Promise.all(Array.from({ length: workers }, worker))
  if (errors.length > 0) throw errors[0]
  return results.toSorted((a, b) => a.index - b.index).map((r) => r.value)
}
