/**
 * The reads of a stream's subtitle minutes: one at a time, the newest wanted first, and only a few
 * waiting. A player that jumps about leaves minutes nobody waits for; those are given up, not read
 * one after the other in front of the one wanted now.
 */

/** A read given up before it began: nothing is known about the minute, ask again. */
export class ReadDropped extends Error {
  constructor() {
    super('the read was given up before it began')
    this.name = 'ReadDropped'
  }
}

interface Job<T> {
  readonly key: number
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (error: unknown) => void
  /** Requests that still wait for it. */
  waiting: number
}

function jobOf<T>(key: number): Job<T> {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: unknown) => void = () => undefined
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { key, promise, resolve, reject, waiting: 0 }
}

export class NewestFirstReads<T> {
  /** Waiting, being read, or read: the same key asked again is the same read. */
  private readonly jobs = new Map<number, Job<T>>()
  /** The last is read next. */
  private queue: Job<T>[] = []
  private running: Promise<void> | null = null

  constructor(
    private readonly read: (key: number) => Promise<T>,
    private readonly bound: number,
  ) {}

  /** `signal`: aborted when the request no longer waits. A read that fails is not kept. */
  get(key: number, signal: AbortSignal): Promise<T> {
    let job = this.jobs.get(key)
    if (signal.aborted) return job?.promise ?? Promise.reject(new ReadDropped())
    if (job === undefined) {
      job = jobOf<T>(key)
      this.jobs.set(key, job)
      this.queue.push(job)
      const [oldest] = this.queue
      if (this.queue.length > this.bound && oldest !== undefined) this.giveUp(oldest)
    } else if (this.queue.includes(job)) {
      this.queue = [...this.queue.filter((other) => other !== job), job]
    }
    const wanted = job
    wanted.waiting += 1
    signal.addEventListener(
      'abort',
      () => {
        wanted.waiting -= 1
        if (wanted.waiting === 0 && this.queue.includes(wanted)) this.giveUp(wanted)
      },
      { once: true },
    )
    this.next()
    return wanted.promise
  }

  /** Give up every read that has not begun. */
  drop(): void {
    for (const job of [...this.queue]) this.giveUp(job)
  }

  /** Settles when the read under way has ended. */
  async idle(): Promise<void> {
    await this.running
  }

  private giveUp(job: Job<T>): void {
    this.queue = this.queue.filter((other) => other !== job)
    this.jobs.delete(job.key)
    job.reject(new ReadDropped())
  }

  private next(): void {
    if (this.running !== null) return
    const job = this.queue.pop()
    if (job === undefined) return
    this.running = this.read(job.key)
      .then(job.resolve, (error: unknown) => {
        this.jobs.delete(job.key)
        job.reject(error)
      })
      .finally(() => {
        this.running = null
        this.next()
      })
  }
}
