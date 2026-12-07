import type { IScopedLogger, MediaScanStatus } from '@dominevo/types'
import { type ScanDeps, scanLibrary } from './scanner.js'
import type { ResolvedSources } from './settings.js'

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

  constructor(
    private readonly deps: ScanDeps,
    private readonly sources: () => Promise<ResolvedSources>,
    private readonly logger: IScopedLogger,
    /** Runs after every scan that finished, in the background, told when that scan started; a failure is logged and changes nothing. */
    private readonly afterScan: (scanStartedAt: number) => Promise<void> = async () => {},
  ) {}

  status(): MediaScanStatus {
    return { ...this.last, running: this.running }
  }

  /** Begin a scan in the background. `false` when one is already running. */
  start(reason: 'timer' | 'manual' | 'boot' | 'settings'): boolean {
    if (this.running) return false
    this.running = true
    this.startedAt = this.deps.now()
    this.logger.info('scan started', { meta: { reason } })
    void this.run()
    return true
  }

  private async run(): Promise<void> {
    try {
      this.last = await scanLibrary(this.deps, await this.sources())
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('scan failed', { meta: { error: message } })
      this.last = {
        ...this.last,
        lastFinishedAt: this.deps.now(),
        lastError: message,
      }
    } finally {
      this.running = false
    }
    try {
      await this.afterScan(this.startedAt)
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
