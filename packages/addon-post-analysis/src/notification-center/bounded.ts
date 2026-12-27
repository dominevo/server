/** Rejects past the bound; the read keeps running and its late answer is ignored. */
export async function bounded<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([work, bound])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
