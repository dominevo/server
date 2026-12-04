/**
 * HomeCom integrations as `integration-instances` (planning#416, D985, D1007): one `connections`
 * record per account under the `integrations` registry id. The body IS the account (the account
 * email and the OAuth tokens in the keychain; brand, region, the chosen gateway and the
 * signed-in label in the open), so the form the instances page edits is the stored shape.
 */
import {
  defineEntryKind,
  entryBody,
  type IConnectionProbe,
  RecordIntegrationInstances,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { z } from 'zod'
import { keepBodyKeys, testBoschInstance } from '../shared/bosch-instances.js'
import {
  buildHomeComFormSchema,
  connectionFromSettings,
  type HomeComConfig,
  HomeComBrandSchema,
  HomeComRegionSchema,
} from './config.js'

export const homeComConnectionsEntryKind = defineEntryKind('connections', {
  title: 'HomeCom accounts',
  schema: entryBody({
    username: z.string().optional().meta({ secret: true }),
    token: z.string().optional().meta({ secret: true }),
    refresh: z.string().optional().meta({ secret: true }),
    brand: HomeComBrandSchema.optional(),
    region: HomeComRegionSchema.optional(),
    gatewayId: z.string().optional(),
    accountLabel: z.string().optional(),
    gatewayCount: z.number().optional(),
  }),
  writeTrigger:
    'an operator signs in, edits or removes a HomeCom account, or a connection stores a rotated token or its gateway',
})
export type HomeComConnectionBody = z.infer<typeof homeComConnectionsEntryKind.schema>

/** Every kind this addon declares, keyed by its name. */
export const homeComRecordKinds = {
  connections: homeComConnectionsEntryKind,
} as const

const SECRET_KEYS: readonly string[] = ['username', 'token', 'refresh']

/** A record read for the runtime: the body, and whether its secrets could not be read. */
export interface HomeComStored {
  readonly settings: Record<string, unknown>
  readonly locked: boolean
}

export async function homeComStoredOf(
  instances: Pick<RecordIntegrationInstances<HomeComConnectionBody>, 'readResolved'>,
  id: string,
): Promise<HomeComStored | null> {
  const read = await instances.readResolved(id)
  if (read === null) return null
  return { settings: { ...read.body }, locked: read.secrets === 'unavailable' }
}

/**
 * The live account of one integration, read from its record. null while it is not signed in; a
 * locked keychain throws so the caller keeps the client it has instead of reconfiguring it
 * without its tokens (D49).
 */
export async function homeComConnectionOf(
  instances: Pick<RecordIntegrationInstances<HomeComConnectionBody>, 'readResolved'>,
  id: string,
): Promise<HomeComConfig | null> {
  const stored = await homeComStoredOf(instances, id)
  if (stored === null) return null
  if (stored.locked) {
    throw new Error('the keychain is locked, the saved HomeCom tokens cannot be read')
  }
  return connectionFromSettings(stored.settings)
}

export interface HomeComInstancesDeps {
  readonly onChanged: () => Promise<void>
  readonly tester: IConnectionProbe
}

export interface HomeComInstances {
  readonly instances: RecordIntegrationInstances<HomeComConnectionBody>
  readonly provider: ReturnType<RecordIntegrationInstances<HomeComConnectionBody>['toProvider']>
  /**
   * The kind's handle: the addon patches a rotated token or a chosen gateway here, and reads a
   * row's secret markers (never their values) to hand the form a "set" view.
   */
  readonly handle: Pick<RecordKindHandle<HomeComConnectionBody>, 'patch' | 'get'>
}

export function buildHomeComInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
  deps: HomeComInstancesDeps,
): HomeComInstances {
  const handle = records.kind(homeComConnectionsEntryKind)
  const instances = new RecordIntegrationInstances<HomeComConnectionBody>(
    records,
    homeComConnectionsEntryKind,
    {
      description: {
        role: 'devices',
        instanceMode: 'multiple',
        kind: 'account',
        canTest: true,
        kinds: [
          {
            id: 'connection',
            label: 'Bosch HomeCom',
            functionCap: 'device-provider',
            role: 'devices',
          },
        ],
      },
      formSchema: () => buildHomeComFormSchema(),
      initialBody: (name): HomeComConnectionBody => ({ name }),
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
    handle,
    provider: keepBodyKeys(
      instances.toProvider(),
      new Set(Object.keys(homeComConnectionsEntryKind.schema.shape)),
    ),
  }
}
