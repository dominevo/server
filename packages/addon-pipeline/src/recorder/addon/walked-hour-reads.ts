import type { RecordingIndex } from '../recording-index.js'

/**
 * What the walks of one index share while they are under way (planning#1368): an hour directory is
 * read, and its account adopted, once for all the lookups that need it at the same time. A read is
 * kept until the last walk of its hour ends. One of the hour that is being written is kept only
 * while it runs: that directory grows.
 */
export class WalkedHourReads {
  /** `hour → directory → its one read`. */
  private readonly reads = new Map<string, Map<string, Promise<void>>>()
  /** `hour → walks` that will read it. */
  private readonly walkers = new Map<string, number>()
  /** Hours whose failed adoption was said. */
  private readonly said = new Set<string>()

  /** @returns ends the walk's claim on these hours. */
  join(deviceId: number, hours: readonly number[]): () => void {
    const keys = hours.map((hour) => hourKey(deviceId, hour))
    for (const key of keys) this.walkers.set(key, (this.walkers.get(key) ?? 0) + 1)
    return () => {
      for (const key of keys) {
        const left = (this.walkers.get(key) ?? 1) - 1
        if (left > 0) {
          this.walkers.set(key, left)
          continue
        }
        this.walkers.delete(key)
        this.reads.delete(key)
      }
    }
  }

  /** The read of `dir` that is under way or done, or else the one that `read` starts. */
  share(
    deviceId: number,
    hour: number,
    dir: string,
    isGrowing: boolean,
    read: () => Promise<void>,
  ): Promise<void> {
    const key = hourKey(deviceId, hour)
    const dirs = this.reads.get(key) ?? new Map<string, Promise<void>>()
    this.reads.set(key, dirs)
    const running = dirs.get(dir)
    if (running !== undefined) return running
    const started = read()
    dirs.set(dir, started)
    const forget = (): void => void dirs.delete(dir)
    // Whoever awaits it hears of a failure; here it only makes room for another try.
    void started.then(isGrowing ? forget : undefined, forget)
    return started
  }

  /** `true` the first time it is asked about an hour. */
  isFirstFailureOf(deviceId: number, hour: number): boolean {
    const key = hourKey(deviceId, hour)
    if (this.said.has(key)) return false
    this.said.add(key)
    return true
  }
}

const hourKey = (deviceId: number, hour: number): string => `${String(deviceId)}/${String(hour)}`

const ofIndex = new WeakMap<RecordingIndex, WalkedHourReads>()

export function walkedHourReadsOf(index: RecordingIndex): WalkedHourReads {
  const reads = ofIndex.get(index) ?? new WalkedHourReads()
  ofIndex.set(index, reads)
  return reads
}
