/**
 * What each system rule has already SAID: the window its state summary was sent for (D647), and
 * the released image of each node it named, to whom and in which message (planning#1678).
 *
 * The digest keeps this on its own rule (`generatedAt`); a state summary rides
 * an ordinary `NcRule`, whose shape is the cap's and has no server-stamped
 * field for it, so the stamp lives here, keyed by rule id. Together with the
 * outbox's dedup key (`state-summary:<ruleId>:<windowEndMs>`) it is what makes
 * a restart neither send a window twice nor skip one silently.
 *
 * `armedAt` is the floor: the moment this process first saw the rule as a
 * summary rule with THIS schedule. A window that closed before it is never
 * sent — turning summary mode on at 10:00 must not deliver the 08:00 summary
 * two hours late, and neither must editing the send time.
 *
 * Write-THROUGH: a stamp that did not land throws to the scheduler, which logs
 * it; the outbox dedup still refuses the second copy.
 *
 * `saidImages` is written when a message naming the image is stored in the outbox, at once or in a
 * summary, so a rule told only at once has a row too: one with no schedule, which is not armed. The
 * two halves have different writers and neither overwrites the other's. It names the outbox row,
 * and whether the image was really said is read from that row (`said-images.ts`).
 */
import type { IScopedLogger } from '@dominevo/types'
import { DurableLedger, type DurableLedgerSpec } from '../../durable/durable-ledger.js'
import { type DurableKindDeps } from '../../durable/durable-wiring.js'
import { ncDurableRecordKinds } from '../nc-durable-record-kinds.js'
import type { NcSaidVerdict } from './said-images.js'

/**
 * @durable class=ledger owner=notification-center
 *   write="a state-summary rule first seen with a schedule (armed), and every window sent, skipped as empty or missed (stamped); a message naming a released image queued for a rule"
 *   retention="one row per rule that is or was a state-summary rule, or named a released image; one image per node in it, one entry per recipient. Deleted with the rule."
 */
const NC_STATE_SUMMARY_STAMPS_COLLECTION = 'notification-center:state-summary-stamps'

const NC_STATE_SUMMARY_STAMPS_COLUMNS = [
  { name: 'ruleId', type: 'TEXT' as const, primaryKey: true, notNull: true },
  { name: 'armedAt', type: 'INTEGER' as const, notNull: true },
  { name: 'lastWindowEnd', type: 'INTEGER' as const, notNull: true },
  { name: 'scheduleKey', type: 'TEXT' as const, notNull: true },
  { name: 'saidImages', type: 'JSON' as const },
] as const

export interface NcStateSummaryStamp {
  readonly ruleId: string
  readonly armedAt: number
  /** The END of the last window sent, skipped as empty, or missed. 0 = none. */
  readonly lastWindowEnd: number
  /** The schedule this stamp was armed for — a different one re-arms. */
  readonly scheduleKey: string
}

/** A released container image or app, on the node it is newer for. */
export interface NcReleasedImage {
  readonly nodeId: string
  readonly version: string
}

/** The image last named for one node, and the message that named it to each recipient. */
export interface NcSaidImage {
  readonly version: string
  /** Target id to outbox row id; `null` = it was sent, and the row is not needed any more. */
  readonly rows: Readonly<Record<string, string | null>>
}

type NcSaidImages = Readonly<Record<string, NcSaidImage>>

/** The stored row: the stamp, and the image last named for each node. */
interface NcRuleSaidRow extends NcStateSummaryStamp {
  readonly saidImages: NcSaidImages
}

/** The schedule of a row that holds images only: its rule never was a summary rule. */
const NOT_ARMED = ''

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function imagesOf(value: unknown): NcSaidImages {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).flatMap(([nodeId, said]) => {
      if (!isRecord(said) || typeof said['version'] !== 'string') return []
      const rows = Object.entries(isRecord(said['rows']) ? said['rows'] : {}).filter(
        (pair): pair is [string, string | null] => pair[1] === null || typeof pair[1] === 'string',
      )
      return [[nodeId, { version: said['version'], rows: Object.fromEntries(rows) }]]
    }),
  )
}

function settledRows(
  rows: NcSaidImage['rows'],
  verdicts: ReadonlyMap<string, NcSaidVerdict>,
): NcSaidImage['rows'] {
  return Object.fromEntries(
    Object.entries(rows).flatMap(([targetId, rowId]) => {
      const verdict = rowId === null ? 'settled' : verdicts.get(rowId)
      if (verdict === 'owed') return []
      return [[targetId, verdict === 'settled' ? null : rowId]]
    }),
  )
}

const SPEC: DurableLedgerSpec<NcRuleSaidRow> = {
  collection: NC_STATE_SUMMARY_STAMPS_COLLECTION,
  columns: NC_STATE_SUMMARY_STAMPS_COLUMNS,
  writeMode: 'write-through',
  keyOf: (row) => row.ruleId,
  toValue: (row) => ({
    armedAt: row.armedAt,
    lastWindowEnd: row.lastWindowEnd,
    scheduleKey: row.scheduleKey,
    saidImages: row.saidImages,
  }),
  fromRecord: (key, data) => {
    const armedAt = data['armedAt']
    const lastWindowEnd = data['lastWindowEnd']
    const scheduleKey = data['scheduleKey']
    if (typeof armedAt !== 'number' || typeof lastWindowEnd !== 'number') return null
    if (typeof scheduleKey !== 'string') return null
    const saidImages = imagesOf(data['saidImages'])
    return { ruleId: key, armedAt, lastWindowEnd, scheduleKey, saidImages }
  },
  loadLimit: 10_000,
}

/** What the scheduler needs of the stamps — a Map in a spec. */
export interface NcStateSummaryStampPort {
  readonly get: (ruleId: string) => NcStateSummaryStamp | undefined
  /** Rejects when the write did not land. */
  readonly put: (row: NcStateSummaryStamp) => Promise<void>
  /** Has the store been READ once? Until then nothing is sent (D49). */
  readonly answered: () => boolean
}

export class NcStateSummaryStampStore {
  private readonly ledger: DurableLedger<NcRuleSaidRow>
  private readonly logger: IScopedLogger
  /** One write after another: each reads the row the one before it left. */
  private chain: Promise<void> = Promise.resolve()

  constructor(deps: DurableKindDeps & { readonly logger: IScopedLogger }) {
    this.logger = deps.logger
    this.ledger = new DurableLedger({
      spec: SPEC,
      kind: deps.records.kind(ncDurableRecordKinds['state-summary-stamps']),
      logger: deps.logger,
    })
  }

  async load(): Promise<number> {
    await this.serial(async () => void (await this.ledger.load()))
    return this.ledger.size
  }

  private serial(work: () => Promise<void>): Promise<void> {
    const run = this.chain.then(work)
    this.chain = run.catch(() => undefined)
    return run
  }

  /** What was named to the rule, by node. */
  images(ruleId: string): NcSaidImages {
    return this.ledger.get(ruleId)?.saidImages ?? {}
  }

  /**
   * The message `rowId` names these images to this recipient. Never throws: a lost mark says them
   * again. A newer image of a node takes the place of the older one, whoever had that.
   */
  async markImages(
    ruleId: string,
    targetId: string,
    rowId: string,
    images: readonly NcReleasedImage[],
  ): Promise<void> {
    await this.writeImages(ruleId, (held) => {
      const next: Record<string, NcSaidImage> = { ...held }
      for (const { nodeId, version } of images) {
        const same = next[nodeId]?.version === version ? next[nodeId].rows : {}
        if (same[targetId] !== null)
          next[nodeId] = { version, rows: { ...same, [targetId]: rowId } }
      }
      return next
    })
  }

  /** Before the outbox forgets old rows: keep what they say of an image, and drop what is owed. */
  async settleImages(verdictOf: (rowId: string) => Promise<NcSaidVerdict>): Promise<void> {
    for (const { ruleId, saidImages } of this.ledger.snapshot()) {
      const verdicts = new Map<string, NcSaidVerdict>()
      for (const { rows } of Object.values(saidImages)) {
        for (const id of Object.values(rows)) {
          if (id !== null) verdicts.set(id, await verdictOf(id))
        }
      }
      if (![...verdicts.values()].some((v) => v === 'settled' || v === 'owed')) continue
      await this.writeImages(ruleId, (held) =>
        Object.fromEntries(
          Object.entries(held).map(([nodeId, { version, rows }]) => [
            nodeId,
            { version, rows: settledRows(rows, verdicts) },
          ]),
        ),
      )
    }
  }

  private async writeImages(
    ruleId: string,
    change: (held: NcSaidImages) => NcSaidImages,
  ): Promise<void> {
    try {
      await this.serial(async () => {
        // A write over a store never read would drop the window it holds.
        if (!this.ledger.hasAnswered()) await this.ledger.load()
        if (!this.ledger.hasAnswered()) throw new Error('the store has not been read')
        const held = this.ledger.get(ruleId)
        await this.ledger.put({
          ...(held ?? { ruleId, armedAt: 0, lastWindowEnd: 0, scheduleKey: NOT_ARMED }),
          saidImages: change(held?.saidImages ?? {}),
        })
      })
    } catch (err) {
      this.logger.warn('a released image is not marked as said: a summary can say it again', {
        meta: { ruleId, error: err instanceof Error ? err.message : String(err) },
      })
    }
  }

  /** The rule is deleted: its row goes with it. */
  forgetRule(ruleId: string): Promise<void> {
    return this.serial(() => this.ledger.forget(ruleId))
  }

  port(): NcStateSummaryStampPort {
    return {
      get: (ruleId) => {
        const held = this.ledger.get(ruleId)
        return held === undefined || held.scheduleKey === NOT_ARMED ? undefined : held
      },
      put: ({ ruleId, armedAt, lastWindowEnd, scheduleKey }) =>
        this.serial(() => {
          const saidImages = this.ledger.get(ruleId)?.saidImages ?? {}
          return this.ledger.put({ ruleId, armedAt, lastWindowEnd, scheduleKey, saidImages })
        }),
      answered: () => this.ledger.hasAnswered(),
    }
  }
}
