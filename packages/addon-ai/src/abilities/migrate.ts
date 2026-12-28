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

const POLICY_ROW_ID = 'policy'

const on = (ability: AiAbilityState['ability']): AiAbilityState => ({
  ability,
  origin: 'table',
  on: true,
  test: null,
})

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
}

async function migrateProfiles({ records, logger }: MigrationDeps): Promise<void> {
  const kind = records.kind(aiRecordKinds['llm-profiles'])
  for (const row of await readAllRows(kind)) {
    const old = OldProfileSchema.safeParse(row.data)
    if (!old.success) continue
    const { supportsVision, ...data }: typeof row.data & { supportsVision?: unknown } = row.data
    const abilities = supportsVision === true ? [on('chat'), on('pictures')] : [on('chat')]
    await kind.put({ id: row.id, data: { ...data, abilities } }, { ifRev: row.rev })
    logger.info('an LLM profile now carries its abilities', {
      tags: { profileId: row.id },
      meta: { profileId: row.id, abilities: abilities.map(({ ability }) => ability).join(' ') },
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
