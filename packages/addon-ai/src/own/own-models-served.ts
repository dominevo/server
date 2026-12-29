/**
 * The models of a person's own accounts, as their conversations are served with them (planning#1699).
 * What is served is a list, and a list is no permission: the switch, the owner and the key are read
 * again before each call (`own-calls.ts`). No profile made here holds a key.
 */
import { type LlmProfile, LlmProfileSchema } from '@dominevo/types'
import { defaultsForModel } from '../catalog/provider-catalog.js'
import { modelIdOf } from '../assist/model-ids.js'
import type { ServedModel } from '../assist/served.js'
import { ownDestinationIdOf, ownModelRefOf, ownProfileIdOf } from './own-ids.js'
import type { StoredOwnModel } from './own-schema.js'
import { isResting, standingOf } from './own-standing.js'
import type { OwnAccountsStore, OwnRow } from './own-store.js'
import { type OwnService, ownServiceOf } from './services.js'

/** One account, in the order Automatic comes to it. */
export interface OwnServedAccount {
  readonly accountId: string
  readonly name: string
  /** Why Automatic skips it now; `null` = it may answer. */
  readonly skipped: 'key-refused' | 'quota-over' | null
}

export interface OwnServed {
  /** Accounts of their own come before the list of the house; `false` = only when picked. */
  readonly first: boolean
  readonly models: readonly ServedModel[]
  readonly accounts: readonly OwnServedAccount[]
}

export const NO_OWN: OwnServed = { first: true, models: [], accounts: [] }

export interface OwnServedDeps {
  readonly store: OwnAccountsStore
  readonly ownFirst: (userId: string) => Promise<boolean>
  readonly now: () => number
}

/** The one thing an account of a person's own may do beside answering: read their home, if they say yes. */
const OWN_FEATURES = ['home-questions'] as const

function profileOf(service: OwnService, accountId: string, model: StoredOwnModel): LlmProfile {
  const { reasoningEffort, contextLength } = defaultsForModel(service.type, model.model)
  const on = (ability: string) => ({ ability, origin: 'table' as const, on: true, test: null })
  return LlmProfileSchema.parse({
    id: ownProfileIdOf(accountId),
    name: model.label,
    kind: service.type.kind,
    addonId: 'ai',
    enabled: true,
    model: model.model,
    abilities: [on('chat'), ...(model.images ? [on('pictures')] : [])],
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    ...(contextLength !== undefined ? { contextLength } : {}),
    // Where, and never with which key.
    providerConfig: { baseUrl: service.baseUrl },
    providerType: service.service,
  })
}

/** What every model of the hub is told with, and is the policy's. */
export type ServedLimits = Omit<ServedModel['limits'], 'contextTokens'>

/** Throws when the switch, the rows or the choice cannot be read. */
export async function ownServedOf(
  { store, ownFirst, now }: OwnServedDeps,
  userId: string,
  salt: string,
  limits: ServedLimits,
): Promise<OwnServed> {
  if (!(await store.allowed())) return NO_OWN
  const rows = await store.of(userId)
  if (rows.length === 0) return NO_OWN
  const at = now()
  const known = rows.flatMap((row) => {
    const service = ownServiceOf(row.data.service)
    return service === null || row.data.picked.length === 0 ? [] : [{ row, service }]
  })
  return {
    first: await ownFirst(userId),
    models: known.flatMap(({ row, service }) =>
      modelsOf(row, service, { salt, at, limits, userId }),
    ),
    accounts: known.map(({ row, service }) => ({
      accountId: row.id,
      name: service.name,
      skipped: skippedOf(row, at),
    })),
  }
}

function skippedOf({ data }: OwnRow, at: number): OwnServedAccount['skipped'] {
  if (standingOf(data, at).state === 'key-refused') return 'key-refused'
  return isResting(data, at) ? 'quota-over' : null
}

function modelsOf(
  row: OwnRow,
  service: OwnService,
  told: {
    readonly salt: string
    readonly at: number
    readonly limits: ServedLimits
    readonly userId: string
  },
): readonly ServedModel[] {
  const { id: accountId, data } = row
  const skipped = skippedOf(row, told.at)
  if (skipped === 'key-refused') return []
  const picked = new Set(data.picked)
  const resting = skipped === 'quota-over'
  return data.models
    .filter(({ model }) => picked.has(model))
    .map((model): ServedModel => {
      const ref = ownModelRefOf(accountId, model.model)
      const profile = profileOf(service, accountId, model)
      const contextTokens = profile.contextLength ?? null
      return {
        ref,
        id: modelIdOf(ref, told.salt),
        label: model.label,
        profile,
        reach: 'hub-cloud',
        destination: null,
        candidate: {
          reach: 'hub-cloud',
          destinationId: ownDestinationIdOf(told.salt, accountId),
          provider: service.name,
          usesYourData: data.usesYourData,
          owner: 'mine',
          resting,
          restingUntil: resting ? data.until : null,
        },
        languages: null,
        contextTokens,
        features: OWN_FEATURES,
        limits: { ...told.limits, contextTokens },
        own: { userId: told.userId, accountId, name: service.name },
      }
    })
}
