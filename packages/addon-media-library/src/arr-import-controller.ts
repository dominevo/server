import type { IScopedLogger } from '@dominevo/types'
import type { AuditWriter } from './audit-ledger.js'
import { runArrImport, type ArrImportDeps } from './arr-import-run.js'
import type { ArrImportReport } from './arr-import.js'

export type ArrImportMode = 'preview' | 'run'

export interface ArrImportStatus {
  readonly running: boolean
  readonly mode: ArrImportMode | null
  readonly startedAt: number | null
  readonly error: string | null
  readonly report: ArrImportReport | null
}

export type ArrStart =
  | { readonly started: true }
  | {
      readonly started: false
      readonly reason: 'arr-source-on'
      readonly sources: readonly string[]
    }
  | {
      readonly started: false
      readonly reason: 'already-running'
      readonly sources: readonly string[]
    }

/** Runs one import at a time in the background; refuses while a Sonarr or Radarr source is still ON. */
export class ArrImportController {
  private running: ArrImportMode | null = null
  private last: Omit<ArrImportStatus, 'running'> = {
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

  status(): ArrImportStatus {
    return { ...this.last, running: this.running !== null }
  }

  start(
    mode: ArrImportMode,
    sourcesOn: readonly string[],
    deps: ArrImportDeps,
    after?: (report: ArrImportReport) => void,
  ): ArrStart {
    if (sourcesOn.length > 0) {
      this.logger.warn('arr import refused: a source is still on', {
        meta: { mode, sources: sourcesOn },
      })
      void this.audit?.record({
        action: 'arr-import',
        outcome: 'skipped',
        reason: 'arr-source-on',
        detail: { mode },
      })
      return { started: false, reason: 'arr-source-on', sources: sourcesOn }
    }
    if (this.running !== null) {
      this.logger.warn('arr import refused: one is already running', {
        meta: { mode, running: this.running },
      })
      void this.audit?.record({
        action: 'arr-import',
        outcome: 'skipped',
        reason: 'already-running',
        detail: { mode },
      })
      return { started: false, reason: 'already-running', sources: [] }
    }
    this.running = mode
    this.last = { mode, startedAt: this.now(), error: null, report: null }
    void (async (): Promise<void> => {
      try {
        const report = await runArrImport(deps, mode)
        this.last = { ...this.last, report }
        void this.audit?.record({
          action: 'arr-import',
          outcome: report.progress.error === null ? 'ok' : 'failed',
          ...(report.progress.error === null ? {} : { reason: report.progress.error }),
          detail: { mode, total: report.progress.total, done: report.progress.done ?? 0 },
        })
        after?.(report)
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause)
        this.logger.error('arr import failed', {
          meta: { mode, error: message },
        })
        this.last = { ...this.last, error: message }
        void this.audit?.record({
          action: 'arr-import',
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
