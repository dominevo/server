/**
 * Homematic integrations as `integration-instances` (planning#416, D985, D1007): one `connections`
 * record per CCU under its registry id. The body is the connection the live session dials (host,
 * interfaces, callback, WebUI user, TLS), the WebUI password a keychain secret declared in the
 * schema. The integrations registry owns the on/off switch (`role: devices`).
 */
import {
  defineEntryKind,
  entryBody,
  type IConnectionProbe,
  type IntegrationTestConnectionResult,
  REDACTED_SECRET,
  type RecordsAccess,
  RecordIntegrationInstances,
  type ResolvedInstance,
} from '@dominevo/types'
import { z } from 'zod'
import type { SysVarOption } from './ccu/ccu-system-variables.js'
import {
  buildConnectionFormSchema,
  connectionFromSettings,
  type HomematicConfig,
} from './config.js'

const sysVarOptionSchema = z.object({ value: z.string(), label: z.string() })

export const HomematicConnectionBodySchema = entryBody({
  host: z.string().nullish(),
  enableHmipRf: z.boolean().nullish(),
  enableBidcosRf: z.boolean().nullish(),
  enableGroups: z.boolean().nullish(),
  enableBidcosWired: z.boolean().nullish(),
  username: z.string().nullish(),
  password: z.string().optional().meta({ secret: true }),
  callbackHost: z.string().nullish(),
  callbackPort: z.number().int().min(1).max(65535).nullish(),
  tls: z.boolean().nullish(),
  /** The system variables the operator picked, by CCU id (planning#970); empty = none, no device. */
  systemVariables: z.array(z.string()).nullish(),
  /** The entries the form offers (`ise_id` and name): refreshed from the CCU by the gateway, never typed. */
  systemVariableCatalog: z.array(sysVarOptionSchema).nullish(),
})
export type HomematicConnectionBody = z.infer<typeof HomematicConnectionBodySchema>

export const homematicConnectionsEntryKind = defineEntryKind('connections', {
  title: 'Homematic CCUs',
  schema: HomematicConnectionBodySchema,
  writeTrigger: 'an operator adds, edits or removes a Homematic CCU',
})

/** Every kind this addon declares, keyed by its name. */
export const homematicRecordKinds = { connections: homematicConnectionsEntryKind } as const

/** The record body as the flat settings the connection schema parses: no name, no unset keys. */
export function connectionSettingsOf(body: HomematicConnectionBody): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (key === 'name' || value === null || value === undefined) continue
    out[key] = value
  }
  return out
}

/** What a reader of one integration gets: the flat settings, or "the keychain is locked" (D49). */
export interface HomematicSettingsRead {
  readonly values: Readonly<Record<string, unknown>>
  /** The keychain could not serve the record's secrets: the password is unknown, not empty. */
  readonly secretsLocked: boolean
}

export function settingsReadOf(
  resolved: ResolvedInstance<HomematicConnectionBody> | null,
): HomematicSettingsRead {
  return resolved === null
    ? { values: {}, secretsLocked: false }
    : {
        values: connectionSettingsOf(resolved.body),
        secretsLocked: resolved.secrets === 'unavailable',
      }
}

export interface HomematicInstancesDeps {
  /** Bring the live CCU sessions in line with the records after a change. */
  readonly onChanged: () => Promise<void>
  /** The CCU probe the Test action runs. */
  readonly tester: Pick<IConnectionProbe, 'testSettings'>
}

export function buildHomematicInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
  deps: HomematicInstancesDeps,
): RecordIntegrationInstances<HomematicConnectionBody> {
  const handle = records.kind(homematicConnectionsEntryKind)
  return new RecordIntegrationInstances<HomematicConnectionBody>(
    records,
    homematicConnectionsEntryKind,
    {
      description: {
        role: 'devices',
        discovery: { mode: 'lan', scopedToInstance: false },
        instanceMode: 'multiple',
        kind: 'connection',
        canTest: true,
        kinds: [
          { id: 'connection', label: 'Homematic', functionCap: 'device-provider', role: 'devices' },
        ],
      },
      formSchema: () => buildConnectionFormSchema(),
      initialBody: (name): HomematicConnectionBody => ({ name }),
      addDevice: () => 'children',
      configured: (body) => (body.host ?? '').trim().length > 0,
      onChanged: () => deps.onChanged(),
      test: async ({ id, values }): Promise<IntegrationTestConnectionResult> => {
        // The stored CCU under the edited form; a saved WebUI password is never retyped, the
        // form hands back its redacted view, so the keychain value stands in.
        const stored = id === null ? null : ((await handle.getResolved(id))?.data ?? null)
        const typed = values['password']
        const password =
          typeof typed === 'string' && typed !== '' && typed !== REDACTED_SECRET
            ? typed
            : (stored?.password ?? '')
        const outcome = await deps.tester.testSettings({
          settings: {
            ...(stored === null ? {} : connectionSettingsOf(stored)),
            ...values,
            password,
          },
        })
        if (outcome.outcome === 'validated') {
          return {
            success: true,
            status: 'validated',
            ...(outcome.latencyMs !== undefined ? { latencyMs: outcome.latencyMs } : {}),
            ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}),
          }
        }
        return { success: false, status: outcome.outcome, error: outcome.error }
      },
    },
  )
}

/** The slice of the instances provider the readers need. */
export type HomematicInstancesReader = Pick<
  RecordIntegrationInstances<HomematicConnectionBody>,
  'readResolved'
>

/** What a reader of one CCU's connection learns from its record. */
export interface HomematicConnectionRead {
  /** The usable connection, or null while the record is absent or holds no usable host. */
  readonly connection: HomematicConfig | null
  /** The keychain could not serve the WebUI password: unknown, never an empty password (D49). */
  readonly secretsLocked: boolean
}

/** The ONE reader of a CCU's connection: the integration's record, never the legacy rows. */
export async function readCcuConnection(
  instances: HomematicInstancesReader,
  integrationId: string,
): Promise<HomematicConnectionRead> {
  const read = settingsReadOf(await instances.readResolved(integrationId))
  return {
    connection: connectionFromSettings(read.values),
    secretsLocked: read.secretsLocked,
  }
}

/** The hosts of the CCUs already set up, for discovery to leave out; an unreadable one is skipped. */
export async function knownCcuHostsOf(deps: {
  readonly instances: HomematicInstancesReader
  readonly integrationIds: readonly string[]
  readonly onUnreadable: (integrationId: string, error: unknown) => void
}): Promise<readonly string[]> {
  const hosts: string[] = []
  for (const id of deps.integrationIds) {
    try {
      const { connection } = await readCcuConnection(deps.instances, id)
      if (connection !== null) hosts.push(connection.host)
    } catch (err: unknown) {
      deps.onUnreadable(id, err)
    }
  }
  return hosts
}

/** A stored string list, or `[]` when the key holds anything else. */
function stringList(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    : []
}

/** The pick list of one CCU: the `ise_id`s the operator chose. `[]` is "none picked". */
export async function readCcuSysVarPicks(
  instances: HomematicInstancesReader,
  integrationId: string,
): Promise<readonly string[]> {
  return stringList(
    settingsReadOf(await instances.readResolved(integrationId)).values['systemVariables'],
  )
}

/** The entries the form offers for one CCU, as last stored. */
export async function readCcuSysVarCatalog(
  instances: HomematicInstancesReader,
  integrationId: string,
): Promise<readonly SysVarOption[]> {
  const stored = settingsReadOf(await instances.readResolved(integrationId)).values[
    'systemVariableCatalog'
  ]
  if (!Array.isArray(stored)) return []
  return stored.flatMap((entry): SysVarOption[] => {
    const parsed = sysVarOptionSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}
