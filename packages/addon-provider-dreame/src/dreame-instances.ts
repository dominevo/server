/**
 * Dreame integrations as `integration-instances` (planning#416, D985, D1007): one `connections`
 * record per cloud account under the `integrations` registry id. The body IS the account (username,
 * password in the keychain, region, timezone, poll cadence), so the form the instances page edits
 * is the stored shape and the addon reads nothing else.
 */
import {
  defineEntryKind,
  entryBody,
  type IConnectionProbe,
  type IntegrationTestConnectionResult,
  REDACTED_SECRET,
  RecordIntegrationInstances,
  type RecordsAccess,
} from '@dominevo/types'
import { z } from 'zod'
import { buildConnectionFormSchema, connectionFromSettings, type DreameConfig } from './config.js'

export const dreameConnectionsEntryKind = defineEntryKind('connections', {
  title: 'Dreamehome accounts',
  schema: entryBody({
    username: z.string().optional(),
    password: z.string().optional().meta({ secret: true }),
    region: z.string().optional(),
    pollIntervalMs: z.number().optional(),
  }),
  writeTrigger: 'an operator adds, edits or removes a Dreame account',
})
export type DreameConnectionBody = z.infer<typeof dreameConnectionsEntryKind.schema>

/** Every kind this addon declares, keyed by its name. */
export const dreameRecordKinds = {
  connections: dreameConnectionsEntryKind,
} as const

/**
 * The live account of one instance, read from its record. null while the credentials are missing;
 * a locked keychain throws so the caller keeps the client it has instead of reconfiguring it with
 * an empty password (D49).
 */
export async function dreameConnectionOf(
  instances: Pick<RecordIntegrationInstances<DreameConnectionBody>, 'readResolved'>,
  id: string,
): Promise<DreameConfig | null> {
  const read = await instances.readResolved(id)
  if (read === null) return null
  if (read.secrets === 'unavailable') {
    throw new Error('the keychain is locked, the saved password cannot be read')
  }
  return connectionFromSettings(read.body)
}

export interface DreameInstancesDeps {
  /** Bring the runtime in line with the records after a change. */
  readonly onChanged: () => Promise<void>
  /** The addon's own credential check (the connection probe `testInstance` runs). */
  readonly tester: IConnectionProbe
}

function typedPassword(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' && value !== REDACTED_SECRET ? value : undefined
}

export function buildDreameInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
  deps: DreameInstancesDeps,
): RecordIntegrationInstances<DreameConnectionBody> {
  const handle = records.kind(dreameConnectionsEntryKind)
  return new RecordIntegrationInstances<DreameConnectionBody>(records, dreameConnectionsEntryKind, {
    description: {
      role: 'devices',
      instanceMode: 'multiple',
      kind: 'account',
      canTest: true,
      kinds: [
        { id: 'connection', label: 'Dreame', functionCap: 'device-provider', role: 'devices' },
      ],
    },
    formSchema: () => buildConnectionFormSchema(),
    initialBody: (name): DreameConnectionBody => ({ name }),
    configured: (body) => connectionFromSettings(body) !== null,
    onChanged: async (_id, change) => {
      if (change !== 'deleted') await deps.onChanged()
    },
    test: async ({ id, values }): Promise<IntegrationTestConnectionResult> => {
      // A saved password is never typed again: the form hands back its view, so read it from the record.
      const stored = id === null ? null : ((await handle.getResolved(id))?.data.password ?? null)
      const password = typedPassword(values['password']) ?? stored ?? ''
      const outcome = await deps.tester.testSettings({
        settings: { ...values, password },
      })
      if (outcome.outcome === 'validated') {
        return {
          success: true,
          status: 'validated',
          ...(outcome.latencyMs !== undefined ? { latencyMs: outcome.latencyMs } : {}),
          ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}),
        }
      }
      return {
        success: false,
        status: outcome.outcome,
        error: outcome.error,
      }
    },
  })
}
