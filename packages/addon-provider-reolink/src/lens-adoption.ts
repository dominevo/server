import { DeviceType, type IScopedLogger } from '@dominevo/types'
import type { z } from 'zod'
import type { ReolinkHubConnection } from './hub-connection.js'
import {
  LENS_CONTAINER_PRIMARY_PREFERENCE,
  type LensDeviceRef,
  lensConfigOf,
  lensGroupOf,
  orphanedLensContainers,
  planLensGroupRemoval,
  ReolinkLensContainer,
  reolinkLensContainerSchema,
} from './lens-container.js'
import { hubLensPlan } from './multifocal-topology.js'
import { ReolinkCamera, type reolinkCameraSchema } from './reolink-camera.js'
import type { HubChannel } from './reolink-hub-session.js'

/** What lens adoption and release need from the kernel, and nothing else. */
export interface LensKernelDevices {
  create(
    stableId: string,
    cls: typeof ReolinkLensContainer,
    config: z.infer<typeof reolinkLensContainerSchema>,
    parentDeviceId: null,
    meta: {
      readonly type: DeviceType
      readonly name: string
      readonly integrationId: string
      readonly primaryChildPreference: string[]
    },
  ): Promise<{ readonly id: number }>
  getChildren(parentDeviceId: number): Promise<readonly { readonly id: number }[]>
  remove(deviceId: number): Promise<void>
}

export type LensLog = Pick<IScopedLogger, 'info'>

export interface LensAdoptionInput {
  readonly stableId: string
  readonly integrationId: string
  readonly channel: Pick<HubChannel, 'channel' | 'uid'>
  readonly connection: Pick<ReolinkHubConnection, 'host' | 'port' | 'username' | 'transport'>
  readonly name: string
  readonly deviceCache: z.infer<typeof reolinkCameraSchema>['deviceCache']
}

/**
 * One channel, two lenses, behind a hub: a container with one camera per lens. The library
 * analysis is not reachable through a hub, so the documented default layout is applied, and
 * the record says so.
 */
export async function adoptLensContainer(
  deps: { readonly devices: LensKernelDevices; readonly logger: LensLog },
  input: LensAdoptionInput,
): Promise<{ readonly deviceId: number; readonly accessoryDeviceIds: readonly number[] }> {
  const { channel, connection, integrationId } = input
  const plan = hubLensPlan(channel.channel)
  const container = await deps.devices.create(
    input.stableId,
    ReolinkLensContainer,
    reolinkLensContainerSchema.parse({
      host: connection.host,
      port: connection.port,
      username: connection.username,
      transport: connection.transport,
      ...(channel.uid ? { uid: channel.uid } : {}),
      integrationId,
      channel: channel.channel,
      deviceCache: input.deviceCache,
      lenses: plan.lenses.map(lensConfigOf),
    }),
    null,
    {
      type: DeviceType.Container,
      name: input.name,
      integrationId,
      primaryChildPreference: [...LENS_CONTAINER_PRIMARY_PREFERENCE],
    },
  )
  if (plan.defaulted === true) {
    deps.logger.info(
      'multi-lens camera behind a hub: the library gives no lens analysis here — default layout applied (motion on the wide lens, zoom and pan/tilt on the tele lens)',
      {
        tags: { deviceId: container.id },
        meta: { integrationId, channel: channel.channel, motionLens: plan.motionLens },
      },
    )
  }
  const lensCameras = await deps.devices.getChildren(container.id)
  return { deviceId: container.id, accessoryDeviceIds: lensCameras.map((c) => c.id) }
}

/**
 * Release a device. A lens camera or a container takes its whole group (every lens and the
 * container); the group's container is removed if no lens is left. Another group is never
 * touched. Anything else removes itself.
 */
export async function releaseLensDevice(
  deps: {
    readonly devices: Pick<LensKernelDevices, 'remove'>
    readonly registry: { getAllForAddon(addonId: string): readonly unknown[] } | null
    readonly addonId: string
    readonly logger: LensLog
  },
  id: number,
): Promise<void> {
  const refs = (): readonly LensDeviceRef[] =>
    (deps.registry?.getAllForAddon(deps.addonId) ?? []).flatMap((d): LensDeviceRef[] => {
      if (d instanceof ReolinkLensContainer) {
        return [{ id: d.id, stableId: d.stableId, kind: 'container' }]
      }
      if (d instanceof ReolinkCamera) {
        return [
          { id: d.id, stableId: d.stableId, kind: 'camera', lensGroup: d.config.get('lensGroup') },
        ]
      }
      return []
    })
  const group = lensGroupOf(refs(), id)
  for (const removeId of planLensGroupRemoval(refs(), id)) await deps.devices.remove(removeId)
  if (group === undefined) return
  for (const orphan of orphanedLensContainers(refs(), group)) {
    deps.logger.info('lens container has no lens left — removed', { tags: { deviceId: orphan } })
    await deps.devices.remove(orphan)
  }
}
