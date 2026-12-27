/** What a script started on a hub, and lets go of however it ends. */
import { errMsg } from '@dominevo/types'

export class Holding {
  private readonly held = new Set<() => Promise<void>>()
  private ending = false

  /** Released after `use`, also when that throws, and by {@link letGoAll} when nobody waits for it. */
  async using<T, R>(
    acquire: () => Promise<T>,
    release: (held: T) => Promise<unknown>,
    use: (held: T) => R | Promise<R>,
  ): Promise<R> {
    if (this.ending) throw new Error('the script is ending')
    const acquiring = acquire()
    let released: Promise<void> | null = null
    // One that is still being acquired is waited for: the hub has started it.
    // Warning: an acquire that times out HERE can still finish on the hub, and leaves a child there.
    const letGo = (): Promise<void> => {
      released ??= acquiring.then(
        async (held) => {
          await release(held)
        },
        () => {},
      )
      return released
    }
    this.held.add(letGo)
    try {
      return await use(await acquiring)
    } finally {
      await letGo().finally(() => this.held.delete(letGo))
    }
  }

  /** Nothing is acquired from here on. What could not be released is answered. */
  async letGoAll(): Promise<readonly string[]> {
    this.ending = true
    const ends = await Promise.allSettled([...this.held].map((letGo) => letGo()))
    return ends.flatMap((end) => (end.status === 'rejected' ? [errMsg(end.reason)] : []))
  }
}

export interface SignalPorts {
  readonly signals: { once(signal: 'SIGINT' | 'SIGTERM', told: () => void): unknown }
  readonly exit: (code: number) => void
  readonly failed: (why: string) => void
}

/** A script that is stopped lets go first. A second signal ends it at once. */
export function letGoOnSignal(holding: Holding, { signals, exit, failed }: SignalPorts): void {
  const on = (signal: 'SIGINT' | 'SIGTERM', code: number): void => {
    signals.once(signal, () => {
      void holding.letGoAll().then((left) => {
        for (const why of left) failed(`a conversion was not released: ${why}`)
        exit(code)
      })
    })
  }
  on('SIGINT', 130)
  on('SIGTERM', 143)
}
