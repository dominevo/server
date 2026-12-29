/**
 * How often keys may be tried (planning#1699): per person, one at a time, and for the whole hub, so
 * that it is no tool to find out which of many keys work. In memory, as the other bounds of a
 * person are: a restart begins the count again.
 */

export interface TryLimit {
  readonly tries: number
  readonly withinMs: number
}

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

export const PERSON_LIMITS: readonly TryLimit[] = [
  { tries: 5, withinMs: 10 * MINUTE },
  { tries: 30, withinMs: DAY },
]
export const HUB_LIMITS: readonly TryLimit[] = [
  { tries: 40, withinMs: 10 * MINUTE },
  { tries: 200, withinMs: DAY },
]
/** Another try of the same person is under way: it is over within seconds. */
const BUSY_MS = 2_000

export type TryTurn =
  | { readonly kind: 'go'; readonly done: () => void }
  | { readonly kind: 'wait'; readonly retryAfterMs: number }

function waitFor(at: readonly number[], limits: readonly TryLimit[], now: number): number {
  const waits = limits.map(({ tries, withinMs }) => {
    const inside = at.filter((one) => one > now - withinMs)
    const opens = inside.at(-tries)
    return opens === undefined ? 0 : opens + withinMs - now
  })
  return Math.max(0, ...waits)
}

export class KeyTries {
  private byPerson = new Map<string, readonly number[]>()
  private all: readonly number[] = []
  private readonly busy = new Set<string>()

  constructor(private readonly now: () => number) {}

  /** A try that begins counts, however it ends. Call `done` when it did. */
  begin(userId: string): TryTurn {
    const now = this.now()
    this.prune(now)
    if (this.busy.has(userId)) return { kind: 'wait', retryAfterMs: BUSY_MS }
    const mine = this.byPerson.get(userId) ?? []
    const wait = Math.max(waitFor(mine, PERSON_LIMITS, now), waitFor(this.all, HUB_LIMITS, now))
    if (wait > 0) return { kind: 'wait', retryAfterMs: wait }
    this.byPerson.set(userId, [...mine, now])
    this.all = [...this.all, now]
    this.busy.add(userId)
    return { kind: 'go', done: () => this.busy.delete(userId) }
  }

  private prune(now: number): void {
    const recent = (at: readonly number[]): readonly number[] => at.filter((one) => one > now - DAY)
    this.all = recent(this.all)
    this.byPerson = new Map(
      [...this.byPerson].flatMap(([userId, at]) => {
        const left = recent(at)
        return left.length === 0 ? [] : [[userId, left] as const]
      }),
    )
  }
}
