/**
 * Bosch Smart Home Controller integrations as `integration-instances` (planning#416, D985,
 * D1007): one `connections` record per controller under the `integrations` registry id. The body
 * IS the connection (host, the client certificate and key and the optional token, all three in
 * the keychain), so the form the instances page edits is the stored shape.
 */
import {
  defineEntryKind,
  entryBody,
  type IConnectionProbe,
  RecordIntegrationInstances,
  type RecordsAccess,
} from '@dominevo/types'
import { z } from 'zod'
import { keepBodyKeys, testBoschInstance } from '../shared/bosch-instances.js'
import { buildConnectionFormSchema, connectionFromSettings, type ShcConfig } from './config.js'

export const shcConnectionsEntryKind = defineEntryKind('connections', {
  title: 'Smart Home Controllers',
  schema: entryBody({
    host: z.string().optional(),
    sslCertificate: z.string().optional().meta({ secret: true }),
    sslKey: z.string().optional().meta({ secret: true }),
    token: z.string().optional().meta({ secret: true }),
  }),
  writeTrigger: 'an operator pairs, edits or removes a Smart Home Controller',
})
export type ShcConnectionBody = z.infer<typeof shcConnectionsEntryKind.schema>

/** Every kind this addon declares, keyed by its name. */
export const shcRecordKinds = { connections: shcConnectionsEntryKind } as const

const SECRET_KEYS: readonly string[] = ['sslCertificate', 'sslKey', 'token']

/**
 * The live connection of one controller, read from its record. null while the connection is
 * incomplete; a locked keychain throws so the caller keeps the client it has instead of
 * reconfiguring it without its certificate (D49).
 */
export async function shcConnectionOf(
  instances: Pick<RecordIntegrationInstances<ShcConnectionBody>, 'readResolved'>,
  id: string,
): Promise<ShcConfig | null> {
  const read = await instances.readResolved(id)
  if (read === null) return null
  if (read.secrets === 'unavailable') {
    throw new Error('the keychain is locked, the saved controller credentials cannot be read')
  }
  return connectionFromSettings(read.body)
}

export interface ShcInstancesDeps {
  readonly onChanged: () => Promise<void>
  readonly tester: IConnectionProbe
}

export interface ShcInstances {
  readonly instances: RecordIntegrationInstances<ShcConnectionBody>
  readonly provider: ReturnType<RecordIntegrationInstances<ShcConnectionBody>['toProvider']>
}

export function buildShcInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
  deps: ShcInstancesDeps,
): ShcInstances {
  const handle = records.kind(shcConnectionsEntryKind)
  const instances = new RecordIntegrationInstances<ShcConnectionBody>(
    records,
    shcConnectionsEntryKind,
    {
      description: {
        role: 'devices',
        instanceMode: 'multiple',
        kind: 'controller',
        canTest: true,
        kinds: [
          {
            id: 'connection',
            label: 'Bosch Smart Home',
            functionCap: 'device-provider',
            role: 'devices',
          },
        ],
      },
      formSchema: () => buildConnectionFormSchema(),
      initialBody: (name): ShcConnectionBody => ({ name }),
      configured: (body) => connectionFromSettings(body) !== null,
      onChanged: async (_id, change) => {
        if (change !== 'deleted') await deps.onChanged()
      },
      test: (input) =>
        testBoschInstance({
          ...input,
          tester: deps.tester,
          handle,
          secretKeys: SECRET_KEYS,
        }),
    },
  )
  return {
    instances,
    provider: keepBodyKeys(
      instances.toProvider(),
      new Set(Object.keys(shcConnectionsEntryKind.schema.shape)),
    ),
  }
}
