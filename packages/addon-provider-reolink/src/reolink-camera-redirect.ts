/**
 * A single camera typed into the NVR / Home Hub form (planning#993). A hub integration made from a
 * camera's address has zero channels, adopts only a gateway and loses every camera event, so the
 * create asks this first: when the host IS a camera (`classifyReolinkHost`), it is added to the
 * default Reolink integration as a standalone camera, exactly as "Add device by IP" does, and no
 * integration is created. An NVR / Home Hub, a host whose model could not be read and a login that
 * failed all fall through (`null`) to today's path: the create makes the integration, and its
 * connection test says what is wrong.
 */
import type { IntegrationInstanceRedirect, IScopedLogger } from '@dominevo/types'
import { DeviceType, type CreateDeviceOrigin } from '@dominevo/types'
import { readHubConnection, type ReolinkHubConnection } from './hub-connection.js'
import type { OnboardedReolinkDevice } from './reolink-discovery-map.js'
import {
  type ReolinkHostInfo,
  type ReolinkHubProbeFactory,
  REOLINK_HUB_TEST_DEADLINE_MS,
} from './reolink-connection-test.js'

/** The slice of the scoped logger the redirect writes to. */
export type ReolinkRedirectLogger = Pick<IScopedLogger, 'info' | 'warn'>

export interface ReolinkCameraRedirectDeps {
  readonly makeProbe: ReolinkHubProbeFactory
  /** Add the camera to the default integration (de-duped); resolves what it now owns. */
  readonly addStandaloneCamera: (input: {
    readonly connection: ReolinkHubConnection
    readonly host: ReolinkHostInfo
  }) => Promise<IntegrationInstanceRedirect>
  readonly logger: ReolinkRedirectLogger
  readonly deadlineMs?: number
}

type HostRead =
  | { readonly kind: 'read'; readonly host: ReolinkHostInfo }
  | { readonly kind: 'failed'; readonly reason: string }

async function readHost(
  connection: ReolinkHubConnection,
  deps: Pick<ReolinkCameraRedirectDeps, 'makeProbe' | 'deadlineMs'>,
): Promise<HostRead> {
  const probe = deps.makeProbe(connection)
  let timer: ReturnType<typeof setTimeout> | null = null
  const deadline = new Promise<HostRead>((resolve) => {
    timer = setTimeout(
      () => resolve({ kind: 'failed', reason: 'login deadline' }),
      deps.deadlineMs ?? REOLINK_HUB_TEST_DEADLINE_MS,
    )
  })
  const read = (async (): Promise<HostRead> => {
    try {
      await probe.login()
      return { kind: 'read', host: await probe.hostInfo() }
    } catch (err) {
      return {
        kind: 'failed',
        reason: err instanceof Error ? err.message : String(err),
      }
    }
  })()
  try {
    return await Promise.race([read, deadline])
  } finally {
    if (timer !== null) clearTimeout(timer)
    await probe.close().catch((): null => null)
  }
}

/** `null` = create the integration as today; otherwise the camera was added and this says where. */
export async function redirectCameraHost(
  values: Readonly<Record<string, unknown>>,
  deps: ReolinkCameraRedirectDeps,
): Promise<IntegrationInstanceRedirect | null> {
  const flat: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (key === 'name' || value === null || value === undefined) continue
    flat[key] = value
  }
  const connection = readHubConnection(flat)
  if (connection.kind !== 'ok') return null
  const where = `${connection.connection.host}:${connection.connection.port}`
  const outcome = await readHost(connection.connection, deps)
  if (outcome.kind === 'failed') {
    deps.logger.warn('reolink: host kind not read — the integration is created as a hub', {
      meta: { where, reason: outcome.reason },
    })
    return null
  }
  if (outcome.host.kind === 'unknown') {
    deps.logger.warn(
      'reolink: the host model could not be read — kept as a hub integration, never claimed to be a camera',
      { meta: { where } },
    )
    return null
  }
  if (outcome.host.kind === 'hub') return null
  deps.logger.info(
    'reolink: the typed address is a camera — added to the default integration, no hub created',
    {
      meta: { where, model: outcome.host.model ?? null },
    },
  )
  return deps.addStandaloneCamera({
    connection: connection.connection,
    host: outcome.host,
  })
}

/**
 * The camera this provider already owns for a typed address. A UID is the identity; the host alone
 * matches only a standalone camera with no UID of its own, because every channel camera of an NVR
 * shares that NVR's host.
 */
export function findOwnedStandaloneCamera(
  onboarded: readonly OnboardedReolinkDevice[],
  connection: Pick<ReolinkHubConnection, 'host' | 'uid'>,
): OnboardedReolinkDevice | undefined {
  const uid = connection.uid !== undefined && connection.uid !== '' ? connection.uid : undefined
  if (uid !== undefined) {
    const byUid = onboarded.find((d) => d.uid === uid)
    if (byUid !== undefined) return byUid
  }
  return onboarded.find(
    (d) => d.channel === undefined && d.uid === undefined && d.host === connection.host,
  )
}

/** The meta a created camera is pre-seeded with: the integration it was created for, when named. */
export function cameraCreateMeta(
  name: string,
  origin: CreateDeviceOrigin | undefined,
): { readonly type: DeviceType.Camera; readonly name: string; readonly integrationId?: string } {
  return {
    type: DeviceType.Camera,
    name,
    ...(origin?.integrationId !== undefined ? { integrationId: origin.integrationId } : {}),
  }
}
