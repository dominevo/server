/**
 * The rows of before abilities and Automatic (planning#1665), rewritten once at a start, before
 * anything serves them. The only place that knows the old fields. A second start finds nothing.
 *
 * A profile is named with its addon from here on (`<addonId>:<profileId>`).
 *
 * What people had stays what they have: the one profile they were served with is the one entry of
 * the chat list, with the home questions and changes it already answered. A profile online that was
 * not allowed stays in the list and is not used, exactly as before.
 */
import {
  type AiAbilityState,
  type AiAssistDestination,
  AiAssistDestinationSchema,
  type IScopedLogger,
  type RecordsAccess,
} from '@dominevo/types'
import { z } from 'zod'
import { StoredAssistPolicySchema } from '../assist/cloud-consent.js'
import { refOf } from '../assist/model-ids.js'
import { aiRecordKinds } from '../record-kinds.js'
import { readAllRows } from '../record-pages.js'
import { type PicturesCatalog, serverMaySayPictures, tableSaysPictures } from './pictures-table.js'

const POLICY_ROW_ID = 'policy'

const stateOf = (
  ability: AiAbilityState['ability'],
  over: Partial<Pick<AiAbilityState, 'origin' | 'on'>> = {},
): AiAbilityState => ({ ability, origin: 'table', on: true, test: null, ...over })

/** A profile row that still says whether it sees pictures with a switch. */
const OldProfileSchema = z.object({ supportsVision: z.boolean() })

const OldPolicySchema = z.object({
  profileId: z.string().min(1).nullable(),
  allowCloud: z.boolean().default(false),
  cloudConsent: AiAssistDestinationSchema.nullable().catch(null),
})

type OldPolicy = z.infer<typeof OldPolicySchema>

function consentsOf({
  profileId,
  allowCloud,
  cloudConsent,
}: OldPolicy): Record<string, AiAssistDestination> {
  return profileId !== null && allowCloud && cloudConsent !== null
    ? { [refOf(profileId)]: cloudConsent }
    : {}
}

export interface MigrationDeps {
  readonly records: Pick<RecordsAccess, 'kind'>
  readonly logger: IScopedLogger
  /** The models a node of the house runs. */
  readonly catalog: PicturesCatalog
}

/**
 * What the picture switch of before becomes. One that was OFF where somebody would say the model
 * sees pictures is kept as off: with no entry the next save would switch it on. Where nobody says
 * so it is no entry, as for any model nobody knows.
 */
function picturesOf(
  supportsVision: boolean,
  model: string,
  providerType: string | null,
  catalog: PicturesCatalog,
): AiAbilityState[] {
  if (supportsVision) return [stateOf('pictures')]
  if (providerType === null) return []
  const table = tableSaysPictures(providerType, model, catalog)
  if (table === true) return [stateOf('pictures', { on: false })]
  // Its server is not asked here, and may still say so later: also over a table that says no.
  return serverMaySayPictures(providerType)
    ? [stateOf('pictures', { origin: 'server', on: false })]
    : []
}

async function migrateProfiles({ records, logger, catalog }: MigrationDeps): Promise<void> {
  const kind = records.kind(aiRecordKinds['llm-profiles'])
  const providers = records.kind(aiRecordKinds['llm-providers'])
  for (const row of await readAllRows(kind)) {
    const old = OldProfileSchema.safeParse(row.data)
    if (!old.success) continue
    const { supportsVision: _switch, ...data }: typeof row.data & { supportsVision?: unknown } =
      row.data
    const { providerId, model } = row.data
    const provider = providerId === undefined ? null : await providers.get(providerId)
    const type = provider?.data.providerType ?? null
    const abilities = [
      stateOf('chat'),
      ...picturesOf(old.data.supportsVision, model, type, catalog),
    ]
    await kind.put({ id: row.id, data: { ...data, abilities } }, { ifRev: row.rev })
    logger.info('an LLM profile now carries its abilities', {
      tags: { profileId: row.id },
      meta: {
        profileId: row.id,
        abilities: abilities.map(({ ability, on }) => (on ? ability : `${ability}:off`)).join(' '),
      },
    })
  }
}

async function migratePolicy({ records, logger }: MigrationDeps): Promise<void> {
  const kind = records.kind(aiRecordKinds['assist-policy'])
  const row = await kind.get(POLICY_ROW_ID)
  if (row === null) return
  const old = OldPolicySchema.safeParse(row.data)
  // A row that is neither shape is not repaired here: reading it says so, and serves nobody.
  if (!old.success) return
  const {
    profileId: _profile,
    allowCloud: _switch,
    cloudConsent: _consent,
    ...rest
  }: typeof row.data & {
    profileId?: unknown
    allowCloud?: unknown
    cloudConsent?: unknown
  } = row.data
  const { profileId } = old.data
  const migrated = StoredAssistPolicySchema.parse({
    ...rest,
    automatic: { chat: profileId === null ? [] : [refOf(profileId)] },
    features: profileId === null ? {} : { [refOf(profileId)]: ['home-questions', 'home-changes'] },
    onlineConsents: consentsOf(old.data),
  })
  await kind.put({ id: POLICY_ROW_ID, data: migrated }, { ifRev: row.rev })
  logger.info('the assistant policy is a list of models now', {
    meta: {
      ...(profileId !== null ? { profileId } : {}),
      onlineAllowed: Object.keys(migrated.onlineConsents).length,
      dailyTokensPerPerson: migrated.dailyTokensPerPerson ?? 0,
    },
  })
}

export async function migrateToAbilities(deps: MigrationDeps): Promise<void> {
  await migrateProfiles(deps)
  await migratePolicy(deps)
}
