/**
 * How an account stands (planning#1699): what is stored, read at a moment. Pure.
 */
import type { AiOwnAccount, AiOwnState } from '@dominevo/types'
import { modelIdOf } from '../assist/model-ids.js'
import { ownModelRefOf } from './own-ids.js'
import type { StoredOwnAccount, StoredOwnModel } from './own-schema.js'
import type { OwnRow } from './own-store.js'
import { quotaEndOf } from './quota-end.js'
import { ownServiceOf, toldOf } from './services.js'

export interface Standing {
  readonly state: AiOwnState
  readonly since: number | null
  readonly until: number | null
}

/** A quota whose end has passed is not over any more, and nobody saw it work yet. */
export function standingOf(
  { state, since, until }: Pick<StoredOwnAccount, 'state' | 'since' | 'until'>,
  now: number,
): Standing {
  if (state !== 'quota-over') return { state, since, until: null }
  const end = quotaEndOf({ since, until })
  return end !== null && end <= now
    ? { state: 'unknown', since: end, until: null }
    : { state, since, until }
}

/** Whether Automatic passes over the account now. */
export function isResting(account: StoredOwnAccount, now: number): boolean {
  return standingOf(account, now).state === 'quota-over'
}

/** The account as its person is shown it; `null` = its service is not on the list any more. */
export function toldAccountOf(row: OwnRow, salt: string, now: number): AiOwnAccount | null {
  const { id, data } = row
  const service = ownServiceOf(data.service)
  if (service === null) return null
  const picked = new Set(data.picked)
  return {
    ...toldOf(service),
    accountId: id,
    limitsUrl: service.limitsUrl,
    ...standingOf(data, now),
    lastAnswerAt: data.lastAnswerAt,
    usesYourData: data.usesYourData,
    models: data.models.map(({ model, label, images }) => ({
      id: modelIdOf(ownModelRefOf(id, model), salt),
      label,
      images,
      picked: picked.has(model),
    })),
  }
}

/** The service's own names behind ids a person sent; `null` = one of them is none of the account's. */
export function modelsBehind(
  ids: readonly string[],
  models: readonly StoredOwnModel[],
  accountId: string,
  salt: string,
): readonly string[] | null {
  const byId = new Map(
    models.map(({ model }) => [modelIdOf(ownModelRefOf(accountId, model), salt), model]),
  )
  const found = [...new Set(ids)].map((id) => byId.get(id))
  const known = found.filter((model) => model !== undefined)
  return known.length === found.length ? known : null
}
