/** Wait for something that arrives over real HTTP; fails with `what` after two seconds. */
export async function until(
  what: string,
  holds: () => boolean | Promise<boolean>,
  ms = 2_000,
): Promise<void> {
  const end = Date.now() + ms
  while (!(await holds())) {
    if (Date.now() > end) throw new Error(`never happened: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
