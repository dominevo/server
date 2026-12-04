/**
 * Rademacher integrations as `integration-instances` (planning#416, D985, D1007): one
 * `connections` record per HomePilot / Start2Smart hub under the `integrations` registry id. The
 * body IS the connection (host, password in the keychain, base path, poll interval), so the form
 * the instances page edits is the stored shape and the addon reads nothing else.
 */
import {
  defineEntryKind,
  entryBody,
  type IntegrationTestConnectionResult,
  type IConnectionProbe,
  REDACTED_SECRET,
  RecordIntegrationInstances,
  type RecordsAccess,
} from '@dominevo/types'
import { z } from 'zod'
import {
  buildConnectionFormSchema,
  connectionFromSettings,
  type RademacherConnectionConfig,
} from './config.js'

export const rademacherConnectionsEntryKind = defineEntryKind('connections', {
  title: 'Rademacher hubs',
  schema: entryBody({
    host: z.string().optional(),
    password: z.string().optional().meta({ secret: true }),
    basePath: z.string().optional(),
    pollIntervalMs: z.number().optional(),
  }),
  writeTrigger: 'an operator adds, edits or removes a Rademacher hub connection',
})
export type RademacherConnectionBody = z.infer<typeof rademacherConnectionsEntryKind.schema>

/** Every kind this addon declares, keyed by its name. */
export const rademacherRecordKinds = {
  connections: rademacherConnectionsEntryKind,
} as const

export interface RademacherInstancesDeps {
  /** Bring the runtime in line with the records after a change. */
  readonly onChanged: () => Promise<void>
  /** The addon's own connection probe (the `connection-test` provider). */
  readonly tester: IConnectionProbe
}

/**
 * The live connection of one instance, read from its record. null while the host is missing; a
 * locked keychain throws so the caller keeps the client it has instead of reconfiguring it with an
 * empty password (D49).
 */
export async function rademacherConnectionOf(
  instances: Pick<RecordIntegrationInstances<RademacherConnectionBody>, 'readResolved'>,
  id: string,
): Promise<RademacherConnectionConfig | null> {
  const read = await instances.readResolved(id)
  if (read === null) return null
  if (read.secrets === 'unavailable') {
    throw new Error('the keychain is locked, the saved password cannot be read')
  }
  return connectionFromSettings(read.body)
}

function typedPassword(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' && value !== REDACTED_SECRET ? value : undefined
}

export function buildRademacherInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
  deps: RademacherInstancesDeps,
): RecordIntegrationInstances<RademacherConnectionBody> {
  const handle = records.kind(rademacherConnectionsEntryKind)
  return new RecordIntegrationInstances<RademacherConnectionBody>(
    records,
    rademacherConnectionsEntryKind,
    {
      description: {
        role: 'devices',
        instanceMode: 'multiple',
        kind: 'connection',
        canTest: true,
        kinds: [
          {
            id: 'connection',
            label: 'Rademacher',
            functionCap: 'device-provider',
            role: 'devices',
          },
        ],
      },
      formSchema: () => buildConnectionFormSchema(),
      initialBody: (name): RademacherConnectionBody => ({ name }),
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
    },
  )
}
