import { READ_TURN_MAX_MS, READS_JUDGED, READS_JUDGED_FOR_MS, SLOW_READ_MS } from './limits.js'

type ReadBytes = Uint8Array | { readonly data: Uint8Array }

/** Reads of one stream, among those of its viewer. */
export interface ReadLane {
  run<T extends ReadBytes>(read: () => Promise<T>): Promise<T>
  readonly bytes: number
  /** Time spent reading, without the time in the queue. */
  readonly ms: number
  /** Nothing of it is read any more: what waits is refused, what is being read comes back to nobody. */
  close(): void
}

interface Read {
  readonly at: number
  readonly ms: number
}

const sizeOf = (read: ReadBytes): number =>
  read instanceof Uint8Array ? read.byteLength : read.data.byteLength

class ClosedError extends Error {
  constructor() {
    super('the stream is closed')
  }
}

/** One read at a time for one viewer, over all the streams of the connection. */
export class ReadTurns {
  private last: Promise<void> = Promise.resolve()
  private reads: readonly Read[] = []

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** `false` while the disk is slow: nothing is read that nobody waits for. */
  get isFast(): boolean {
    const since = this.now() - READS_JUDGED_FOR_MS
    const known = this.reads.filter(({ at }) => at >= since).toSorted((a, b) => a.ms - b.ms)
    return (known[Math.floor(known.length / 2)]?.ms ?? 0) <= SLOW_READ_MS
  }

  lane(): ReadLane {
    let bytes = 0
    let ms = 0
    let closed = false
    let refuseAll = (): void => {}
    const whenClosed = new Promise<never>((_resolve, reject) => {
      refuseAll = () => reject(new ClosedError())
    })
    // Nobody may be waiting when the stream closes.
    whenClosed.catch(() => {})
    return {
      get bytes() {
        return bytes
      },
      get ms() {
        return Math.round(ms)
      },
      run: (read) =>
        Promise.race([
          whenClosed,
          this.inTurn(async () => {
            if (closed) throw new ClosedError()
            const from = this.now()
            const result = await read()
            const took = this.now() - from
            this.reads = [...this.reads, { at: this.now(), ms: took }].slice(-READS_JUDGED)
            bytes += sizeOf(result)
            ms += took
            return result
          }),
        ]),
      close: () => {
        closed = true
        refuseAll()
      },
    }
  }

  private inTurn<T>(task: () => Promise<T>): Promise<T> {
    const before = this.last
    let end = (): void => {}
    this.last = new Promise((resolve) => {
      end = resolve
    })
    return before.then(async () => {
      const timer = setTimeout(end, READ_TURN_MAX_MS)
      try {
        return await task()
      } finally {
        clearTimeout(timer)
        end()
      }
    })
  }
}
