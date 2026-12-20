/**
 * Television accessory orchestrator — every `media-player` device.
 *
 * One `Accessory` of the TELEVISION category carrying the Television service
 * (`builders/television/television-service.ts`). Unlike a generic device it is
 * never bridged: HomeKit only gives the Television its remote and input picker
 * as an accessory of its own, so it publishes standalone with the same setup
 * code and QR panel as a camera, and `unexposeDevice` clears its pairing.
 */
import { Accessory, Categories } from '@homebridge/hap-nodejs'
import type { AddonContext } from '@dominevo/types'

import { populateAccessoryInfo } from './builders/accessory-info.js'
import { buildHapWireProbe } from './builders/hap-wire-probe.js'
import { buildTelevision } from './builders/television/television-service.js'
import { accessoryUuidFor } from './kind.js'
import { shapeCapsFor } from '../reconcile/accessory-shape.js'
import type { BuilderContext, CameraMapperOptions, DeviceMapper } from './types.js'

export interface TelevisionAccessoryInput {
  readonly ctx: AddonContext
  readonly deviceId: string
  readonly displayName: string
  readonly options: CameraMapperOptions
}

/** The device has no media-player binding YET (a composed device grafts it after boot); the reconcile attaches it when it arrives. */
export class MediaPlayerNotBoundError extends Error {
  constructor(deviceId: number) {
    super(`export-hap: device ${deviceId} has no media-player binding to export`)
    this.name = 'MediaPlayerNotBoundError'
  }
}

export async function buildTelevisionAccessory(
  input: TelevisionAccessoryInput,
): Promise<DeviceMapper> {
  const { ctx, deviceId, displayName, options } = input
  const numericId = Number.parseInt(deviceId, 10)
  if (!Number.isFinite(numericId)) {
    throw new Error(`export-hap: cannot map device '${deviceId}' — id is not numeric`)
  }
  const proxy = await ctx.fetchDevice(numericId)
  const capNames = (proxy.binding?.entries ?? []).map((entry) => entry.capName)
  if (proxy.mediaPlayer === undefined) {
    throw new MediaPlayerNotBoundError(numericId)
  }

  const accessory = new Accessory(
    displayName,
    accessoryUuidFor('television', numericId, options.instanceId),
  )
  accessory.category = Categories.TELEVISION
  await populateAccessoryInfo(accessory, proxy, displayName, 'Television')

  const bctx: BuilderContext = {
    ctx,
    accessory,
    proxy,
    numericDeviceId: numericId,
    displayName,
    options,
  }
  const built = await buildTelevision(bctx, options.television)
  const probe = buildHapWireProbe(bctx, accessory)

  return {
    accessory,
    accessories: [accessory],
    builtFrom: { caps: shapeCapsFor('television', capNames), role: null },
    async dispose(): Promise<void> {
      await probe.dispose()
      await built.handle.dispose()
    },
  }
}
