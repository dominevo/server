/**
 * The hosts whose link contribution waits for a source device that has not bound
 * its capability yet. A device that registers or binds asks for a retry, after a
 * short debounce. No polling timer: a dropped event is covered by the retry the
 * converge asks for.
 */
export const LINK_SOURCE_DEBOUNCE_MS = 2_000

export class LinkSourceWait {
  /** Host key → the source devices it waits for. */
  private waiting: ReadonlyMap<string, ReadonlySet<number>> = new Map()
  /** Devices that changed since the running pass began: its reads may predate them. */
  private changed: ReadonlySet<number> = new Set()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly retry: () => void,
    private readonly debounceMs: number,
  ) {}

  any(): boolean {
    return this.waiting.size > 0
  }

  hosts(): ReadonlySet<string> {
    return new Set(this.waiting.keys())
  }

  passStarted(): void {
    this.changed = new Set()
  }

  deviceChanged(deviceId: number): void {
    this.changed = new Set([...this.changed, deviceId])
    if ([...this.waiting.values()].some((ids) => ids.has(deviceId))) this.schedule()
  }

  /** True when `host` was not waiting before. */
  hold(host: string, sourceIds: readonly number[]): boolean {
    const isNew = !this.waiting.has(host)
    this.waiting = new Map([...this.waiting, [host, new Set(sourceIds)]])
    if (sourceIds.some((id) => this.changed.has(id))) this.schedule()
    return isNew
  }

  release(host: string): void {
    this.waiting = new Map([...this.waiting].filter(([key]) => key !== host))
  }

  keepOnly(hosts: ReadonlySet<string>): void {
    this.waiting = new Map([...this.waiting].filter(([key]) => hosts.has(key)))
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private schedule(): void {
    this.stop()
    this.timer = setTimeout(() => {
      this.timer = null
      this.retry()
    }, this.debounceMs)
    this.timer.unref?.()
  }
}
