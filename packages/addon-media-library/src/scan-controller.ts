import type { IScopedLogger, MediaScanStatus } from '@dominevo/types'
import type { ScanReading } from './library-problems.js'
import { type ScanCounts, type ScanDeps, scanLibrary } from './scanner.js'
import type { ResolvedSources } from './settings.js'

/** `folder-back`: a folder can be read again. `retry`: the last scan is old and did not read everything. */
export type ScanReason = 'timer' | 'manual' | 'boot' | 'settings' | 'folder-back' | 'retry'

/** What a finished scan tells the work that follows it. */
export interface ScanReport extends ScanReading {
  readonly startedAt: number
  readonly reason: ScanReason
  /** Items with no row before this scan: new to the library, whatever date their source gives them. */
  readonly inserted: ReadonlySet<string>
}

/** Runs scans one at a time: a second request while one runs is answered "already running", never queued. */
export class ScanController {
  private running = false
  private last: MediaScanStatus = {
    running: false,
    lastFinishedAt: null,
    lastError: null,
    items: 0,
    files: 0,
    probed: 0,
    reused: 0,
    skipped: 0,
  }
  private timer: NodeJS.Timeout | null = null
  private startedAt = 0
  private inserted = new Set<string>()
  private held = 0
  /** A scan asked for while scans were held: it runs when the last hold is lifted. */
  private asked: ScanReason | null = null
  private current: Promise<void> = Promise.resolve()

  constructor(
    private readonly deps: ScanDeps,
    private readonly sources: () => Promise<ResolvedSources>,
    private readonly logger: IScopedLogger,
    /** Runs after every scan that finished, in the background, told when it started and which items it inserted; a failure is logged and changes nothing. */
    private readonly afterScan: (scan: ScanReport) => Promise<void> = async () => {},
  ) {}

  status(): MediaScanStatus {
    return { ...this.last, running: this.running }
  }

  /**
   * No scan starts until the answer is called; answers once the running one is over. A scan asked for
   * meanwhile is remembered, and starts when the last hold is lifted.
   */
  async hold(): Promise<() => void> {
    this.held += 1
    await this.current
    let released = false
    return () => {
      if (released) return
      released = true
      this.held -= 1
      const asked = this.asked
      if (this.held > 0 || asked === null) return
      this.asked = null
      this.start(asked)
    }
  }

  /** Begin a scan in the background. `false` when one is already running, or scans are held. */
  start(reason: ScanReason): boolean {
    if (this.held > 0) this.asked ??= reason
    if (this.running || this.held > 0) return false
    this.running = true
    this.startedAt = this.deps.now()
    this.inserted = new Set()
    this.logger.info('scan started', { meta: { reason } })
    void this.deps.audit?.record({ action: 'scan-started', outcome: 'ok', detail: { reason } })
    this.current = this.run(reason)
    return true
  }

  private async run(reason: ScanReason): Promise<void> {
    let counts: ScanCounts | null = null
    let failure: string | null = null
    let reading: ScanReading = { folders: { kind: 'failed' }, unread: [] }
    try {
      const inserted = this.inserted
      this.last = await scanLibrary(
        {
          ...this.deps,
          onInserted: (ids) => ids.forEach((id) => inserted.add(id)),
          onCounts: (c) => {
            counts = c
          },
          onRead: (read) => {
            reading = read
          },
        },
        await this.sources(),
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('scan failed', { meta: { error: message } })
      failure = message
      this.last = {
        ...this.last,
        lastFinishedAt: this.deps.now(),
        lastError: message,
      }
    } finally {
      this.running = false
    }
    // Exactly one finish row per scan, whatever happened: a scan that threw is `failed` with its reason.
    await this.deps.audit?.record({
      action: 'scan-finished',
      outcome: failure === null ? 'ok' : 'failed',
      ...(failure === null ? {} : { reason: failure }),
      detail: {
        durationMs: this.deps.now() - this.startedAt,
        items: this.last.items,
        files: this.last.files,
        ...(counts === null ? {} : counts),
      },
    })
    try {
      const { startedAt, inserted } = this
      await this.afterScan({ startedAt, reason, inserted, ...reading })
    } catch (error) {
      this.logger.warn('after-scan work failed', {
        meta: { error: String(error) },
      })
    }
  }

  /** (Re)arm the rescan timer; `0` minutes turns it off. */
  schedule(minutes: number): void {
    this.clearTimer()
    if (minutes <= 0) return
    this.timer = setInterval(() => this.start('timer'), minutes * 60_000)
    this.timer.unref()
  }

  stop(): void {
    this.asked = null
    this.clearTimer()
  }

  private clearTimer(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }
}
