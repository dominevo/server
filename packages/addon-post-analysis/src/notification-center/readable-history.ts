/**
 * Which delivery rows a reader of everybody's history may be told of (planning#1662, D1301).
 *
 * That a personal rule with a service condition fired is a fact about its owner. Its rows are told
 * to the owner alone, and so is a row of another rule that says this one took its place. A reader the
 * hub cannot name is nobody's owner. Who reads their own notifiers is not asked this: the
 * notification reached them.
 *
 * The outbox asks while it reads, before a row counts for anything: a row that may not be told takes
 * no place in a page, none in the reach of a scan, and does not choose which other row is answered.
 */
import type { NcRule } from '@dominevo/types'
import type { NcOutboxEntry, NcOutboxPayload } from './outbox.js'
import { gateOwnerOf } from './service-value-privacy.js'

/** The stored rule, for a row written before the rule had its condition. */
export type RuleById = (ruleId: string) => Pick<NcRule, 'ownerUserId' | 'conditions'> | null

type Winner = NonNullable<NcOutboxPayload['replacedBy']>

/** What of a row says whose it is. */
export interface OwnedRow {
  readonly ruleId: string
  readonly payload: Pick<NcOutboxPayload, 'gateOwner'> & {
    readonly replacedBy?: Pick<Winner, 'ruleId' | 'gateOwner'>
  }
}

export function mayReadDelivery(
  { ruleId, payload }: OwnedRow,
  userId: string | null,
  ruleOf: RuleById,
): boolean {
  const { gateOwner, replacedBy } = payload
  return [
    gateOwner,
    ownerNow(ruleId, ruleOf),
    replacedBy?.gateOwner,
    replacedBy === undefined ? undefined : ownerNow(replacedBy.ruleId, ruleOf),
  ].every((owner) => owner === undefined || owner === userId)
}

export function ownerNow(ruleId: string, ruleOf: RuleById): string | undefined {
  const rule = ruleOf(ruleId)
  return rule === null ? undefined : gateOwnerOf(rule)
}

/** A stored row before it is parsed: whose it is, and where it went. */
export interface StoredRow extends OwnedRow {
  readonly targetId: string
}

/**
 * Says whether a stored row may be told to the reader of a query. `entryOf` parses the whole row,
 * for a rule that needs more of it than whose it is; `null` = it does not parse.
 */
export type MayReadRow = (row: StoredRow, entryOf: () => NcOutboxEntry | null) => boolean

/** Of the rules a filter names, those this reader may be told of: the rows of the others are none. */
export function readableRuleIds(
  ruleIds: readonly string[],
  userId: string | null,
  ruleOf: RuleById,
): readonly string[] {
  return ruleIds.filter((id) => mayReadDelivery({ ruleId: id, payload: {} }, userId, ruleOf))
}

function textAt(value: object, key: string): string | undefined {
  const found: unknown = Reflect.get(value, key)
  return typeof found === 'string' ? found : undefined
}

/**
 * Whose a row is, read from what is stored: also of a row that parses as nothing else, so that it is
 * judged before it counts for anything.
 */
export function storedOwnedRow(data: Readonly<Record<string, unknown>>): StoredRow {
  const payload: unknown = data['payload']
  const stored: object = typeof payload === 'object' && payload !== null ? payload : {}
  const by: unknown = Reflect.get(stored, 'replacedBy')
  const owner = textAt(stored, 'gateOwner')
  const winner = typeof by === 'object' && by !== null ? by : undefined
  const winnerOwner = winner === undefined ? undefined : textAt(winner, 'gateOwner')
  return {
    ruleId: textAt(data, 'ruleId') ?? '',
    targetId: textAt(data, 'targetId') ?? '',
    payload: {
      ...(owner === undefined ? {} : { gateOwner: owner }),
      ...(winner === undefined
        ? {}
        : {
            replacedBy: {
              ruleId: textAt(winner, 'ruleId') ?? '',
              ...(winnerOwner === undefined ? {} : { gateOwner: winnerOwner }),
            },
          }),
    },
  }
}
