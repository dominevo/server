import type { IScopedLogger } from '@dominevo/types'
import type { AuditWriter } from './audit-ledger.js'
import {
  runArrFollowImport,
  type ArrFollowDeps,
  type ArrFollowReport,
} from './arr-follow-import.js'

export type ArrFollowMode = 'preview' | 'run'

export interface ArrFollowStatus {
  readonly running: boolean
  readonly mode: ArrFollowMode | null
  readonly startedAt: number | null
  readonly error: string | null
  readonly report: ArrFollowReport | null
}

export type ArrFollowStart =
  | { readonly started: true }
  | { readonly started: false; readonly reason: 'no-arr-connection' | 'already-running' }

/** Runs one follow import at a time in the background; refuses when neither Sonarr nor Radarr is connected. */
export class ArrFollowImportController {
  private running: ArrFollowMode | null = null
  private last: Omit<ArrFollowStatus, 'running'> = {
    mode: null,
    startedAt: null,
    error: null,
    report: null,
  }

  constructor(
    private readonly logger: IScopedLogger,
    private readonly now: () => number,
    /** The audit record: one row per import run (or refused start). */
    private readonly audit?: AuditWriter,
  ) {}

  status(): ArrFollowStatus {
    return { ...this.last, running: this.running !== null }
  }

  start(mode: ArrFollowMode, deps: ArrFollowDeps): ArrFollowStart {
    if (deps.series === null && deps.movies === null) {
      this.logger.warn('follow import refused: neither Sonarr nor Radarr has a URL and key', {
        meta: { mode },
      })
      void this.audit?.record({
        action: 'arr-follow-import',
        outcome: 'skipped',
        reason: 'no-arr-connection',
        detail: { mode },
      })
      return { started: false, reason: 'no-arr-connection' }
    }
    if (this.running !== null) {
      this.logger.warn('follow import refused: one is already running', {
        meta: { mode, running: this.running },
      })
      void this.audit?.record({
        action: 'arr-follow-import',
        outcome: 'skipped',
        reason: 'already-running',
        detail: { mode },
      })
      return { started: false, reason: 'already-running' }
    }
    this.running = mode
    this.last = { mode, startedAt: this.now(), error: null, report: null }
    void (async (): Promise<void> => {
      try {
        const report = await runArrFollowImport(deps, mode)
        this.last = { ...this.last, report }
        void this.audit?.record({
          action: 'arr-follow-import',
          outcome: 'ok',
          detail: { mode, durationMs: report.finishedAt - report.startedAt },
        })
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause)
        this.logger.error('follow import failed', { meta: { mode, error: message } })
        this.last = { ...this.last, error: message }
        void this.audit?.record({
          action: 'arr-follow-import',
          outcome: 'failed',
          reason: message,
          detail: { mode },
        })
      } finally {
        this.running = null
      }
    })()
    return { started: true }
  }
}
