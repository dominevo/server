import type { IScopedLogger, MediaScanStatus } from '@dominevo/types'
import type { ScanFolders } from './library-problems.js'
import { type ScanCounts, type ScanDeps, scanLibrary } from './scanner.js'
import type { ResolvedSources } from './settings.js'

/** What a finished scan tells the work that follows it. */
export interface ScanReport {
  readonly startedAt: number
  /** Items with no row before this scan: new to the library, whatever date their source gives them. */
  readonly inserted: ReadonlySet<string>
  readonly folders: ScanFolders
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

  /** Begin a scan in the background. `false` when one is already running. */
  start(reason: 'timer' | 'manual' | 'boot' | 'settings' | 'folder-back'): boolean {
    if (this.running) return false
    this.running = true
    this.startedAt = this.deps.now()
    this.inserted = new Set()
    this.logger.info('scan started', { meta: { reason } })
    void this.deps.audit?.record({ action: 'scan-started', outcome: 'ok', detail: { reason } })
    void this.run()
    return true
  }

  private async run(): Promise<void> {
    let counts: ScanCounts | null = null
    let failure: string | null = null
    let folders: ScanFolders = { kind: 'failed' }
    try {
      const inserted = this.inserted
      this.last = await scanLibrary(
        {
          ...this.deps,
          onInserted: (ids) => ids.forEach((id) => inserted.add(id)),
          onCounts: (c) => {
            counts = c
          },
          onFolders: (unread) => {
            folders = unread === null ? { kind: 'read' } : { kind: 'unread', root: unread }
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
      await this.afterScan({ startedAt: this.startedAt, inserted: this.inserted, folders })
    } catch (error) {
      this.logger.warn('after-scan work failed', {
        meta: { error: String(error) },
      })
    }
  }

  /** (Re)arm the rescan timer; `0` minutes turns it off. */
  schedule(minutes: number): void {
    this.stop()
    if (minutes <= 0) return
    this.timer = setInterval(() => this.start('timer'), minutes * 60_000)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }
}
