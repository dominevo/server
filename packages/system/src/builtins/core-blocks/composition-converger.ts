/**
 * The compositions' half of the converge: the whole set, to the composer.
 *
 * It has its own chain, apart from the launch queue: a queue takes over a minute
 * at boot and the composer is not ready for the first apply, so the retry must
 * not wait for the queue. One `composer.apply` at a time; requests made while one
 * runs share exactly one more. No timer of its own (D3): every converge asks.
 * The release of a deleted block takes its turn for the composer only, never
 * behind a pass that has not reached it.
 *
 * A composition whose old code runner is still up, or whose launch is still under
 * way, is NOT sent as a composition. It is sent among the held blocks, never
 * left out: an absent block is withdrawn by the composer.
 */
import {
  COMPOSER_RUNNER_ID,
  type ComposerApplyInput,
  type ComposerApplyResult,
  type ComposerUnreadableBlock,
  type Composition,
  type CoreBlock,
  coreBlockComposition,
  errMsg,
  type IScopedLogger,
  type UnreleasedClaim,
} from '@dominevo/types'
import { blockIdFromAddonId } from './block-package.js'
import type { BlockProcessHost, BlockRunnerSnapshot, BlockStoreView } from './block-supervisor.js'
import { reportBlockStatus } from './report-block-status.js'

/** The composer's one verb, as the supervisor needs it. */
export interface ComposerPort {
  apply(input: ComposerApplyInput): Promise<ComposerApplyResult>
}

export interface ClaimReleaseReport {
  readonly error: string | null
  readonly unreleased: readonly UnreleasedClaim[]
}

export interface CompositionConvergerDeps {
  readonly store: BlockStoreView
  readonly host: Pick<BlockProcessHost, 'list'>
  /** Null when this node exposes no composer, and then every composition says so. */
  readonly composer: ComposerPort | null
  readonly integrationId: () => string | null
  readonly storeLoaded: () => boolean
  readonly logger: IScopedLogger
  /** A launch of this block is under way. */
  readonly isLaunching: (blockId: string) => boolean
  /** The supervisor stopped: nothing more is done. */
  readonly isHalted: () => boolean
  readonly afterPass?: () => void
}

interface PlacedComposition {
  readonly block: CoreBlock
  readonly composition: Composition
}

interface Placed {
  /** Sent as compositions. */
  readonly ready: readonly PlacedComposition[]
  /** Held back until the old runner is gone. */
  readonly waiting: readonly PlacedComposition[]
}

const OLD_RUNNER_REASON =
  'its old code runner is still up — the composition is applied once it is stopped'

export class CompositionConverger {
  /** Restarts not yet delivered to the composer. Stores nothing durable (D62). */
  private pendingRestarts: ReadonlySet<string> = new Set()
  /**
   * Empty applies still owed: the composer withdraws only after TWO agree
   * (D49), and a boot sends one. Only an apply the composer says it ACTED on
   * (`result.acted`) pays one off — it can refuse with the store loaded.
   */
  private emptyAppliesOwed = 2
  /** Consecutive applies that could not reach the composer: warned once per run. */
  private failedApplies = 0
  /** Composition ids the operator deleted. Passed until their claims are released. */
  private retiredBlockIds: ReadonlySet<string> = new Set()
  /** What the last composition apply said about claim releases. */
  private report: ClaimReleaseReport = { error: null, unreleased: [] }
  /** The passes, one at a time. */
  private passes: Promise<unknown> = Promise.resolve()
  /** Whoever is talking to the composer: a pass or a release, one at a time. */
  private applying: Promise<unknown> = Promise.resolve()
  /** The last listing of the runners, for a release, which does not list again. */
  private runners: readonly BlockRunnerSnapshot[] = []
  /** The pass asked for and not yet begun: every request until it begins shares it. */
  private queued: Promise<void> | null = null

  constructor(private readonly deps: CompositionConvergerDeps) {}

  get releaseReport(): ClaimReleaseReport {
    return this.report
  }

  askRestart(blockId: string): void {
    this.pendingRestarts = new Set([...this.pendingRestarts, blockId])
  }

  /** No pass begins before `ready`. It never rejects. */
  holdUntil(ready: Promise<void>): void {
    this.passes = this.passes.then(() => ready)
  }

  /** A pass that begins after this call. Never rejects. */
  request(): Promise<void> {
    if (this.queued !== null) return this.queued
    const run = this.passes.then(() => {
      this.queued = null
      return this.pass()
    })
    this.queued = run
    this.passes = run
    return run
  }

  /**
   * One apply that names a deleted block retired, so its claims are released
   * before this resolves. Never behind a launch.
   */
  releaseRetired(blockId: string): Promise<readonly UnreleasedClaim[]> {
    return this.withComposer(() => this.releaseNow(blockId))
  }

  private withComposer<T>(work: () => Promise<T>): Promise<T> {
    const run = this.applying.then(work, work)
    this.applying = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private async pass(): Promise<void> {
    if (this.deps.isHalted()) return
    try {
      // A launch under way now may have ended by the time the listing answers.
      const launching = this.launchingCompositions()
      this.runners = await this.deps.host.list()
      await this.withComposer(() => this.converge(launching))
      if (!this.deps.isHalted()) this.deps.afterPass?.()
    } catch (err: unknown) {
      this.deps.logger.error('core-blocks converge failed', { meta: { error: errMsg(err) } })
    }
  }

  private launchingCompositions(): ReadonlySet<string> {
    return new Set(
      this.deps.store
        .list()
        .map((block) => block.id)
        .filter((id) => this.deps.isLaunching(id)),
    )
  }

  private placed(launching: ReadonlySet<string>): Placed {
    const runners = this.runners
    const up = new Set(
      runners.filter((r) => r.state !== 'stopped').map((r) => blockIdFromAddonId(r.name)),
    )
    const all = this.deps.store.list().flatMap((block): readonly PlacedComposition[] => {
      const composition = coreBlockComposition(block)
      return composition === null ? [] : [{ block, composition }]
    })
    const busy = (id: string): boolean =>
      up.has(id) || launching.has(id) || this.deps.isLaunching(id)
    return {
      ready: all.filter(({ block }) => !busy(block.id)),
      waiting: all.filter(({ block }) => busy(block.id)),
    }
  }

  private applyInput(
    { ready, waiting }: Placed,
    unreadable: readonly ComposerUnreadableBlock[],
    restart: ReadonlySet<string>,
    retired: ReadonlySet<string>,
  ): ComposerApplyInput {
    return {
      integrationId: this.deps.integrationId(),
      storeLoaded: this.deps.storeLoaded(),
      blocks: ready.map(({ block, composition }) => ({
        id: block.id,
        name: block.name,
        enabled: block.enabled,
        updatedAt: block.updatedAt,
        composition,
      })),
      restartBlockIds: [...restart],
      unreadableBlocks: [
        ...unreadable,
        ...waiting.map(({ block }) => ({
          id: block.id,
          name: block.name,
          error: OLD_RUNNER_REASON,
        })),
      ],
      retiredBlockIds: [...retired],
    }
  }

  /**
   * Send every composition placed here to the composer and mirror its verdicts
   * into the block status, reason verbatim. A `starting` verdict (the composer
   * does not trust its store or seed yet) is mirrored as `starting`; the next
   * converge is the retry.
   */
  private async converge(launching: ReadonlySet<string>): Promise<void> {
    if (this.deps.isHalted()) return
    // The store is read HERE, after the last wait: a deleted composition must not be sent live.
    const placed = this.placed(launching)
    const compositions = [...placed.ready, ...placed.waiting]
    // An unreadable composition is NOT absent: it is sent every pass, so its
    // device is held and its failure named (D49).
    const unreadable = this.deps.store.unreadableCompositions()
    const nothingToSay = compositions.length === 0 && unreadable.length === 0
    if (nothingToSay && this.emptyAppliesOwed === 0 && this.retiredBlockIds.size === 0) return
    const composer = this.deps.composer
    if (composer === null) {
      if (this.retiredBlockIds.size > 0) {
        this.report = {
          error: 'no composer is available on this node — claims cannot be released',
          unreleased: [],
        }
      }
      await this.failAll(
        compositions,
        'no composer is available on this node — a composition cannot run here',
      )
      return
    }
    if (this.runners.find((r) => r.name === COMPOSER_RUNNER_ID)?.state === 'failed') {
      await this.failAll(
        compositions,
        "the composer runner's crash circuit-breaker tripped — no composition runs until it is restarted",
      )
      return
    }
    const sentIds = new Set(placed.ready.map(({ block }) => block.id))
    const restart = new Set([...this.pendingRestarts].filter((id) => sentIds.has(id)))
    const sentRetired = this.retiredBlockIds
    try {
      const result = await composer.apply(this.applyInput(placed, unreadable, restart, sentRetired))
      if (this.deps.isHalted()) return
      if (this.failedApplies > 0) {
        this.deps.logger.info('the composer answered again', {
          meta: { failedApplies: this.failedApplies },
        })
        this.failedApplies = 0
      }
      this.pendingRestarts = new Set([...this.pendingRestarts].filter((id) => !restart.has(id)))
      this.emptyAppliesOwed =
        !nothingToSay || !result.acted ? 2 : Math.max(0, this.emptyAppliesOwed - 1)
      this.noteRelease(result, sentRetired)
      await this.mirror(placed, result)
    } catch (err: unknown) {
      if (this.deps.isHalted()) return
      await this.unreachable(compositions, errMsg(err))
    }
  }

  private async mirror(placed: Placed, result: ComposerApplyResult): Promise<void> {
    const verdicts = new Map(result.blocks.map((v) => [v.blockId, v]))
    for (const { block } of placed.ready) {
      const verdict = verdicts.get(block.id)
      if (verdict === undefined) {
        await this.status(block.id, 'starting', 'the composer did not answer for this block')
      } else {
        await this.status(block.id, verdict.status, verdict.reason)
      }
    }
    for (const { block } of placed.waiting)
      await this.status(block.id, 'starting', OLD_RUNNER_REASON)
  }

  /**
   * An unreachable composer tells us NOTHING about a block (D49): a status
   * already reported stays. Only a block never reported learns it is waiting.
   */
  private async unreachable(
    compositions: readonly PlacedComposition[],
    error: string,
  ): Promise<void> {
    this.report = { error, unreleased: [] }
    this.failedApplies += 1
    if (this.failedApplies === 1) {
      this.deps.logger.warn(
        'the composer could not be reached — compositions keep their last status',
        { meta: { error, compositions: compositions.length } },
      )
    }
    for (const { block } of compositions) {
      if (block.status === 'stopped' && block.enabled) {
        await this.status(block.id, 'starting', `the composer is not reachable yet: ${error}`)
      }
    }
  }

  private async releaseNow(blockId: string): Promise<readonly UnreleasedClaim[]> {
    const composer = this.deps.composer
    if (composer === null) {
      throw new Error(
        `core-blocks: claims of "${blockId}" were not released — no composer is available on this node — claims cannot be released`,
      )
    }
    const sent = new Set([...this.retiredBlockIds, blockId])
    this.retiredBlockIds = sent
    let result: ComposerApplyResult
    try {
      const placed = this.placed(new Set())
      result = await composer.apply(
        this.applyInput(placed, this.deps.store.unreadableCompositions(), new Set(), sent),
      )
    } catch (err: unknown) {
      throw new Error(`core-blocks: claims of "${blockId}" were not released — ${errMsg(err)}`, {
        cause: err,
      })
    }
    const unreleased = result.unreleasedClaims ?? []
    if (!result.acted) {
      throw new Error(
        `core-blocks: claims of "${blockId}" were not released — the composer did not apply — claims stay until it does`,
      )
    }
    this.settleRetired(sent, unreleased)
    return unreleased.filter((claim) => claim.owner === blockId)
  }

  /**
   * After an apply that acted: an id it SENT stays retired only while it still
   * holds a claim; an id added meanwhile is left alone.
   */
  private settleRetired(sent: ReadonlySet<string>, unreleased: readonly UnreleasedClaim[]): void {
    const failed = new Set(unreleased.map((claim) => claim.owner))
    this.retiredBlockIds = new Set(
      [...this.retiredBlockIds].filter((id) => !sent.has(id) || failed.has(id)),
    )
  }

  /** Remember which retired ids still hold a claim. An apply that did not act keeps every id. */
  private noteRelease(result: ComposerApplyResult, sent: ReadonlySet<string>): void {
    const unreleased = result.unreleasedClaims ?? []
    if (!result.acted) {
      this.report = {
        error: 'the composer did not apply — claims stay until it does',
        unreleased,
      }
      return
    }
    this.report = { error: null, unreleased }
    this.settleRetired(sent, unreleased)
  }

  private async failAll(compositions: readonly PlacedComposition[], reason: string): Promise<void> {
    for (const { block } of compositions) await this.status(block.id, 'failed', reason)
  }

  private status(blockId: string, status: CoreBlock['status'], error?: string): Promise<void> {
    return reportBlockStatus(this.deps.store, blockId, status, error)
  }
}
