/**
 * Home Connect integrations as `integration-instances` (planning#416, D985, D1007): one
 * `connections` record per account under the `integrations` registry id. The body IS the account
 * (the access and refresh tokens and the appliance pairing keys in the keychain; the appliance
 * rows, each with its device description, and the signed-in label in the open), so the form the
 * instances page edits is the stored shape and the addon reads nothing else.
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
  APPLIANCE_SECRETS_KEY,
  buildHomeConnectFormSchema,
  connectionFromSettings,
  type HomeConnectConfig,
  homeConnectApplianceRowSchema,
} from './config.js'

/** The device descriptions ride on the appliance rows, so a body outgrows the 64 KiB default. */
const HOME_CONNECT_MAX_BODY_BYTES = 1024 * 1024

export const homeConnectConnectionsEntryKind = defineEntryKind('connections', {
  title: 'Home Connect accounts',
  schema: entryBody({
    token: z.string().optional().meta({ secret: true }),
    refresh: z.string().optional().meta({ secret: true }),
    /** JSON of `haId -> { psk, iv64? }`: one string in the keychain. */
    applianceSecrets: z.string().optional().meta({ secret: true }),
    appliances: z.array(homeConnectApplianceRowSchema).optional(),
    accountLabel: z.string().optional(),
  }),
  writeTrigger:
    'an operator signs in, edits or removes a Home Connect account, or a connection stores what it learned',
  maxDataBytes: HOME_CONNECT_MAX_BODY_BYTES,
})
export type HomeConnectConnectionBody = z.infer<typeof homeConnectConnectionsEntryKind.schema>

/** Every kind this addon declares, keyed by its name. */
export const homeConnectRecordKinds = {
  connections: homeConnectConnectionsEntryKind,
} as const

const SECRET_KEYS: readonly string[] = ['token', 'refresh', APPLIANCE_SECRETS_KEY]

/** A record read for the connection code: the body as the settings map it parses, or null. */
export interface HomeConnectStored {
  readonly settings: Record<string, unknown>
  /** The keychain is locked: the secrets are absent from `settings`, stored but unreadable. */
  readonly locked: boolean
}

export async function homeConnectStoredOf(
  instances: Pick<RecordIntegrationInstances<HomeConnectConnectionBody>, 'readResolved'>,
  id: string,
): Promise<HomeConnectStored | null> {
  const read = await instances.readResolved(id)
  if (read === null) return null
  return { settings: { ...read.body }, locked: read.secrets === 'unavailable' }
}

/**
 * The live account of one integration, read from its record. null while the account is not
 * signed in; a locked keychain throws so the caller keeps the client it has instead of
 * reconfiguring it without its tokens (D49).
 */
export async function homeConnectConnectionOf(
  instances: Pick<RecordIntegrationInstances<HomeConnectConnectionBody>, 'readResolved'>,
  id: string,
): Promise<HomeConnectConfig | null> {
  const stored = await homeConnectStoredOf(instances, id)
  if (stored === null) return null
  if (stored.locked) {
    throw new Error('the keychain is locked, the saved Home Connect tokens cannot be read')
  }
  return connectionFromSettings(stored.settings)
}

export interface HomeConnectInstancesDeps {
  readonly onChanged: () => Promise<void>
  readonly tester: IConnectionProbe
}

export interface HomeConnectInstances {
  readonly instances: RecordIntegrationInstances<HomeConnectConnectionBody>
  readonly provider: ReturnType<RecordIntegrationInstances<HomeConnectConnectionBody>['toProvider']>
  /** The kind's handle: the addon patches what a connection learned (tokens, descriptions) here. */
  readonly handle: Pick<RecordKindHandle<HomeConnectConnectionBody>, 'patch'>
}

export function buildHomeConnectInstances(
  records: Pick<RecordsAccess, 'kind' | 'owner'>,
  deps: HomeConnectInstancesDeps,
): HomeConnectInstances {
  const handle = records.kind(homeConnectConnectionsEntryKind)
  const instances = new RecordIntegrationInstances<HomeConnectConnectionBody>(
    records,
    homeConnectConnectionsEntryKind,
    {
      description: {
        role: 'devices',
        instanceMode: 'multiple',
        kind: 'account',
        canTest: true,
        kinds: [
          {
            id: 'connection',
            label: 'Bosch Home Connect',
            functionCap: 'device-provider',
            role: 'devices',
          },
        ],
      },
      formSchema: () => buildHomeConnectFormSchema(),
      initialBody: (name): HomeConnectConnectionBody => ({ name }),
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
      new Set(Object.keys(homeConnectConnectionsEntryKind.schema.shape)),
    ),
  }
}
