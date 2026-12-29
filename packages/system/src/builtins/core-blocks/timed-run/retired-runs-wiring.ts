/**
 * When the stored "Run for…" actions are converted (D1315): the rows before anything reads them,
 * the pet fountains once the device registry answers.
 */
import {
  ALL_CAPABILITY_DEFINITIONS,
  capUnitResolver,
  errMsg,
  type IScopedLogger,
  type RecordsAccess,
} from '@dominevo/types'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import {
  convertStoredFountainRuns,
  convertStoredRetiredRuns,
  type FountainRunsDeps,
  type RetiredRunsStores,
} from './retired-runs-conversion.js'

export const RETIRED_RUNS_RETRY_MS = 5_000
export const RETIRED_RUNS_MAX_ATTEMPTS = 24

export interface RetiredRunsUpgradeDeps
  extends Pick<FountainRunsDeps, 'fountainIds' | 'blocks' | 'saveCode' | 'schedulersChanged'> {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly isDisposed: () => boolean
  readonly delay?: (ms: number) => Promise<void>
}

/** One per boot. */
export class RetiredRunsUpgrade {
  private readonly stores: RetiredRunsStores
  private readonly units = capUnitResolver(ALL_CAPABILITY_DEFINITIONS)
  /** Every block row was read and written: from then on only the other rows are tried again. */
  private blocksDone = false
  private rowsDone = false

  constructor(private readonly deps: RetiredRunsUpgradeDeps) {
    const { records } = deps
    this.stores = {
      blocks: records.kind(coreBlocksRecordKinds.blocks),
      actions: records.kind(coreBlocksRecordKinds.actions),
      schedulers: records.kind(coreBlocksRecordKinds.schedulers),
      templates: records.kind(coreBlocksRecordKinds.templates),
    }
  }

  /** Before the block store loads, and again before each retried load. Never throws. */
  async beforeLoad(): Promise<void> {
    if (!this.blocksDone) await this.convertRows(true)
  }

  /** ARMED, never awaited: the registry answers only after boot. Tried a bounded number of times. */
  async arm(): Promise<void> {
    const { deps } = this
    const wait =
      deps.delay ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    for (let attempt = 1; !deps.isDisposed(); attempt += 1) {
      try {
        if (!this.rowsDone && (await this.convertRows(false)) > 0) await deps.schedulersChanged()
        await convertStoredFountainRuns({ ...deps, ...this.common() })
        if (this.rowsDone) return
      } catch (error: unknown) {
        if (attempt === RETIRED_RUNS_MAX_ATTEMPTS) {
          deps.logger.warn('timed turn-on: the runs of pet fountains were not converted', {
            meta: { attempts: attempt, error: errMsg(error) },
          })
        }
      }
      if (attempt === RETIRED_RUNS_MAX_ATTEMPTS) return
      await wait(RETIRED_RUNS_RETRY_MS)
    }
  }

  private common() {
    return { stores: this.stores, units: this.units, now: () => Date.now() }
  }

  /** How many schedulers moved. */
  private async convertRows(withBlocks: boolean): Promise<number> {
    const report = await convertStoredRetiredRuns({
      ...this.common(),
      withBlocks,
      logger: this.deps.logger,
    })
    this.rowsDone = report.complete
    if (withBlocks) this.blocksDone = report.complete
    return report.schedulers
  }
}
