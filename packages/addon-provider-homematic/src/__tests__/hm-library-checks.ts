/**
 * The order in which the library reports an outage, with its own delays (nodehomematic 0.11,
 * `CentralUnit.connectionCheck` and `ConnectionRecovery`; checked against the real library on
 * loopback). Every 15 s a pass asks the interfaces one after another and WAITS for the recovery of
 * the first one that is lost; the later passes join that same recovery. Until it ends nothing is
 * said about the others, and one that answers again by then is never reported at all.
 */
import type { Session } from './hm-session-harness.js'

const CHECK_MS = 15_000
/** The library takes an interface it has not heard for this long as lost, even if it answers. */
const CALLBACK_SILENCE_MS = 180_000
const COOLDOWN_MS = 30_000
const WARMUP_MS = 15_000
const FIRST_RETRY_MS = 5_000
const MAX_RETRY_MS = 60_000
const MAX_ATTEMPTS = 8

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function recover(isAway: () => boolean): Promise<boolean> {
  for (let failures = 0; failures < MAX_ATTEMPTS; failures += 1) {
    if (failures > 0) await sleep(Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), MAX_RETRY_MS))
    await sleep(COOLDOWN_MS)
    if (isAway()) continue
    await sleep(WARMUP_MS)
    if (!isAway()) return true
  }
  return false
}

/** Runs until the fake timers of the spec are dropped. */
export function runLibraryChecks<T>(session: Session<T>, order: readonly string[]): void {
  const running = new Map<string, Promise<boolean>>()
  const heardAt = new Map<string, number>()

  const isLost = (name: string): boolean => {
    if (session.away.has(name)) return true
    const silent = Date.now() - (heardAt.get(name) ?? Date.now()) > CALLBACK_SILENCE_MS
    if (!silent) heardAt.set(name, Date.now())
    return silent
  }
  const recoverOnce = (name: string): Promise<boolean> => {
    const known = running.get(name)
    if (known !== undefined) return known
    const recovery = recover(() => session.away.has(name)).then((recovered) => {
      running.delete(name)
      if (recovered) heardAt.set(name, Date.now())
      return recovered
    })
    running.set(name, recovery)
    return recovery
  }
  const pass = async (): Promise<void> => {
    for (const name of order) {
      if (!isLost(name)) continue
      session.tell(name, 'RECONNECTING')
      session.tell(name, (await recoverOnce(name)) ? 'CONNECTED' : 'FAILED')
    }
  }
  for (const name of order) heardAt.set(name, Date.now())
  setInterval(() => void pass(), CHECK_MS)
}
