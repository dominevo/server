/**
 * Profile store over the `llm-profiles` and `llm-meta` record kinds.
 *
 * A profile row is a provider id, a model and the parameters (planning#880). What the provider
 * owns - endpoint, key, node - lives in `llm-providers` (`provider-store.ts`, where the key sits
 * in the row's keychain slot); this store composes the two back into the `LlmProfile` the
 * dispatch reads (`compose-profile.ts`). A profile whose provider is gone, and an invalid row,
 * are dropped on read: nothing dispatches to a half profile.
 *
 * A secret (key or header value) the keychain cannot serve right now is the PROVIDER's lock; `lockedReason(profileId)`
 * answers it for the provider that profile was last composed from, so a call fails explicitly
 * instead of going out unauthenticated.
 */
import {
  type AiAbilityState,
  type IScopedLogger,
  type LlmProfile,
  type RecordKindHandle,
  type RecordRow,
  type RecordsAccess,
  recordInstanceSwitch,
  withAbility,
} from '@dominevo/types'
import { abilitiesForSave } from './abilities/derive.js'
import { composeProfile } from './compose-profile.js'
import { namesProvider, sameConnection } from './orphan-profile.js'
import { type ProviderRecord, ProviderStore } from './provider-store.js'
import { aiRecordKinds, type LlmMetaBody, type LlmProfileBody } from './record-kinds.js'
import { readAllRows } from './record-pages.js'

export const SEED_PROFILE_ID = 'seed-ollama-lan'
export const SEED_PROVIDER_ID = 'prov-seed-ollama-lan'
const SEED_MARKER_ID = 'seededDefaults'

/** A profile as the store writes it: its provider by id, never the provider's own fields. */
export type ProfileDraft = Omit<LlmProfileBody, 'apiKey' | 'enabled'> & {
  readonly id: string
  readonly enabled: boolean
}

export class ProfileStore {
  /** profileId -> the provider its latest read was composed from. */
  private readonly providerOf = new Map<string, string>()
  /** profileId -> the reason it was last reported dropped, so a poll does not repeat the line. */
  private readonly reported = new Map<string, string>()

  constructor(
    private readonly profiles: RecordKindHandle<LlmProfileBody>,
    private readonly meta: RecordKindHandle<LlmMetaBody>,
    readonly providers: ProviderStore,
    private readonly logger?: IScopedLogger,
  ) {}

  static of(records: Pick<RecordsAccess, 'kind'>, logger?: IScopedLogger): ProfileStore {
    return new ProfileStore(
      records.kind(aiRecordKinds['llm-profiles']),
      records.kind(aiRecordKinds['llm-meta']),
      ProviderStore.of(records, logger),
      logger,
    )
  }

  /** A profile left out of the answer is said once, with why: silence reads as "never existed". */
  private dropped(row: RecordRow<LlmProfileBody>, providerId: string): void {
    const reason =
      typeof providerId !== 'string' || providerId === ''
        ? 'the profile names no provider (providerId is missing)'
        : `its provider "${providerId}" does not exist`
    if (this.reported.get(row.id) === reason) return
    this.reported.set(row.id, reason)
    this.logger?.warn('an LLM profile is not served', {
      tags: { profileId: row.id },
      meta: { profileId: row.id, providerId, reason },
    })
  }

  /** Why a secret of this profile's provider cannot be used right now; `null` = usable (or none). */
  lockedReason(profileId: string): string | null {
    const providerId = this.providerOf.get(profileId)
    return providerId === undefined ? null : this.providers.lockedReason(providerId)
  }

  private compose(
    row: RecordRow<LlmProfileBody>,
    providerId: string,
    byId: ReadonlyMap<string, ProviderRecord>,
  ): LlmProfile | null {
    const provider = byId.get(providerId)
    if (provider === undefined) {
      this.dropped(row, providerId)
      return null
    }
    this.reported.delete(row.id)
    this.providerOf.set(row.id, providerId)
    return composeProfile(row.id, row.data, provider)
  }

  /** Profiles with the provider's key RESOLVED (secrets.ts redacts for the wire); invalid rows dropped. */
  async list(): Promise<LlmProfile[]> {
    const [rows, providers] = await Promise.all([readAllRows(this.profiles), this.providers.list()])
    const byId = new Map(providers.map((p) => [p.id, p]))
    return rows.flatMap((row) => {
      const profile = this.compose(row, row.data.providerId, byId)
      return profile === null ? [] : [profile]
    })
  }

  /** Every row as stored. */
  async rows(): Promise<RecordRow<LlmProfileBody>[]> {
    return readAllRows(this.profiles)
  }

  async getById(id: string): Promise<LlmProfile | null> {
    const row = await this.profiles.get(id)
    if (row === null) return null
    const provider = await this.providers.getById(row.data.providerId)
    if (provider === null) {
      this.dropped(row, row.data.providerId)
      return null
    }
    return this.compose(row, row.data.providerId, new Map([[provider.id, provider]]))
  }

  /** The ids of the profiles that use a provider. */
  async profileIdsOf(providerId: string): Promise<string[]> {
    return (await this.rows()).filter((r) => r.data.providerId === providerId).map((r) => r.id)
  }

  /** The models of the profiles that use one provider. */
  async modelsOf(providerId: string): Promise<string[]> {
    return (await this.rows()).flatMap(({ data }) =>
      data.providerId === providerId ? [data.model] : [],
    )
  }

  async upsert(draft: ProfileDraft): Promise<void> {
    const { id, enabled, ...rest } = draft
    recordInstanceSwitch(id, enabled)
    await this.profiles.put({ id, data: rest })
  }

  /** One ability of a profile, and nothing else of its row. */
  async setAbility(id: string, state: AiAbilityState): Promise<void> {
    const row = await this.profiles.get(id)
    if (row === null) throw new Error(`profile "${id}" not found`)
    const abilities = withAbility(row.data.abilities, state)
    await this.profiles.put({ id, data: { ...row.data, abilities } }, { ifRev: row.rev })
  }

  async delete(id: string): Promise<void> {
    await this.profiles.delete(id)
    this.providerOf.delete(id)
  }

  /**
   * Link the profile rows that name no provider to the one they already ran on (planning#1565).
   *
   * Such a row was written before providers were records of their own, on a hub that did not run
   * the version that moved it. Safe only when nothing is guessed: exactly one saved provider is the
   * same connection (kind and every setting), and neither side holds a secret. Anything else is
   * left for an administrator, who repairs it by choosing a provider in the profile. Runs at every
   * start and finds nothing once done; never throws.
   */
  async relinkOrphans(): Promise<void> {
    try {
      const orphans = (await this.rows()).filter((row) => !namesProvider(row.data))
      if (orphans.length === 0) return
      const providers = await this.providers.list()
      for (const row of orphans) {
        const found = sameConnection(row.data, providers)
        if (typeof found === 'string') {
          this.logger?.warn('an LLM profile without a provider was not repaired', {
            tags: { profileId: row.id },
            meta: { profileId: row.id, reason: found },
          })
          continue
        }
        await this.profiles.put(
          { id: row.id, data: { ...row.data, providerId: found.id } },
          { ifRev: row.rev },
        )
        this.logger?.info('an LLM profile without a provider was linked to the one it ran on', {
          tags: { profileId: row.id },
          meta: { profileId: row.id, providerId: found.id },
        })
      }
    } catch (err: unknown) {
      this.logger?.warn('LLM profiles without a provider could not be repaired at this start', {
        meta: { error: err instanceof Error ? err.name : 'unknown' },
      })
    }
  }

  /** Idempotent template seed (spec §2): one DISABLED LAN-Ollama provider and profile,
   *  guarded by a marker so a deleted seed never re-appears. */
  async ensureSeeded(): Promise<void> {
    if ((await this.meta.get(SEED_MARKER_ID)) !== null) return
    await this.providers.upsert({
      id: SEED_PROVIDER_ID,
      providerType: 'ollama',
      name: 'LAN Ollama (example)',
      providerConfig: { baseUrl: 'http://ollama.lan:11434/v1' },
    })
    // Parsed, not written literally: every bound and policy field carries a
    // schema default, and the seed must acquire them the same way an operator's
    // profile does. A hand-written literal here silently drifts from the schema.
    const {
      enabled: _stored,
      apiKey: _slot,
      ...body
    } = aiRecordKinds['llm-profiles'].schema.parse({
      name: 'LAN Ollama (example)',
      addonId: 'ai',
      model: 'llama3.2:3b',
      abilities: abilitiesForSave({
        before: null,
        model: 'llama3.2:3b',
        providerId: SEED_PROVIDER_ID,
        pictures: null,
        // The hub's own example, on a model it knows.
        answers: 'table',
      }),
      providerId: SEED_PROVIDER_ID,
    })
    // enabled: false - a discoverability hint, not a working profile (spec §2).
    await this.upsert({ ...body, id: SEED_PROFILE_ID, enabled: false })
    await this.meta.put({ id: SEED_MARKER_ID, data: { at: Date.now() } })
  }
}
