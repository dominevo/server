/**
 * When the stored "Run for…" actions are converted (D1315): the rows before anything reads them,
 * what could not be read or written then a little later, the pet fountains once the device
 * registry answers.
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
  convertLiveRetiredRuns,
  convertStoredFountainRuns,
  convertStoredRetiredRuns,
  type FountainRunsDeps,
  type RetiredRunsStores,
  RetiredRunsVoice,
} from './retired-runs-conversion.js'

export const RETIRED_RUNS_RETRY_MS = 5_000
export const RETIRED_RUNS_MAX_ATTEMPTS = 24

export interface RetiredRunsUpgradeDeps
  extends Pick<FountainRunsDeps, 'fountainIds' | 'blocks' | 'saveCode' | 'schedulersChanged'> {
  readonly records: RecordsAccess
  readonly logger: IScopedLogger
  readonly isDisposed: () => boolean
  /** True once the block store holds the rows: from then on a block is rewritten through it. */
  readonly blocksLoaded: () => boolean
  readonly delay?: (ms: number) => Promise<void>
}

/** One per boot. */
export class RetiredRunsUpgrade {
  private readonly stores: RetiredRunsStores
  private readonly units = capUnitResolver(ALL_CAPABILITY_DEFINITIONS)
  private readonly voice: RetiredRunsVoice
  /** Every block was read, and what could be moved is written. */
  private blocksDone = false
  private rowsDone = false
  private attempts = 0
  private running: Promise<void> | null = null

  constructor(private readonly deps: RetiredRunsUpgradeDeps) {
    const { records } = deps
    this.voice = new RetiredRunsVoice(deps.logger)
    this.stores = {
      blocks: records.kind(coreBlocksRecordKinds.blocks),
      actions: records.kind(coreBlocksRecordKinds.actions),
      schedulers: records.kind(coreBlocksRecordKinds.schedulers),
      templates: records.kind(coreBlocksRecordKinds.templates),
    }
  }

  /**
   * Before the block store loads, and again before each retried load. Never throws: whatever goes
   * wrong here is tried again by {@link arm}, and must not keep the automations from starting.
   */
  async beforeLoad(): Promise<void> {
    if (this.blocksDone || this.deps.blocksLoaded()) return
    try {
      await this.convertRows(true)
    } catch (error: unknown) {
      this.deps.logger.warn('timed turn-on: the conversion before the load failed; tried again', {
        meta: { error: errMsg(error) },
      })
    }
  }

  /**
   * ARMED, never awaited: what `beforeLoad` could not read or write is tried again, and the pet
   * fountains are asked of the registry, which answers only after boot. A bounded number of times;
   * called again after a late load, it starts counting afresh.
   */
  arm(): Promise<void> {
    this.attempts = 0
    this.running ??= this.retry().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async retry(): Promise<void> {
    const { deps } = this
    const wait =
      deps.delay ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    while (!deps.isDisposed()) {
      this.attempts += 1
      const failure = await this.attempt()
      if (failure === null) return
      if (this.attempts >= RETIRED_RUNS_MAX_ATTEMPTS) {
        deps.logger.warn('timed turn-on: not every "Run for" action was converted', {
          meta: { attempts: this.attempts, error: failure },
        })
        return
      }
      await wait(RETIRED_RUNS_RETRY_MS)
    }
  }

  /** One try; null when nothing is left to do, otherwise what is. */
  private async attempt(): Promise<string | null> {
    const { deps } = this
    try {
      if (!this.rowsDone && (await this.convertRows(false)) > 0) await deps.schedulersChanged()
      // The rows are not touched under a loaded store: its blocks are saved through it.
      if (!this.blocksDone && deps.blocksLoaded()) {
        this.blocksDone = await convertLiveRetiredRuns({ ...deps, ...this.common() })
      }
      const fountainsDone = await convertStoredFountainRuns({ ...deps, ...this.common() })
      if (!this.rowsDone) return 'some stored rows could not be read or written'
      if (!this.blocksDone) return 'some automations could not be read or written'
      return fountainsDone ? null : 'some runs of pet fountains could not be written'
    } catch (error: unknown) {
      return errMsg(error)
    }
  }

  private common() {
    return { stores: this.stores, units: this.units, voice: this.voice, now: () => Date.now() }
  }

  /** How many schedulers moved. */
  private async convertRows(withBlocks: boolean): Promise<number> {
    const report = await convertStoredRetiredRuns({
      ...this.common(),
      withBlocks,
      logger: this.deps.logger,
    })
    this.rowsDone = report.rowsComplete
    if (withBlocks) this.blocksDone = report.blocksComplete
    return report.schedulers
  }
}
