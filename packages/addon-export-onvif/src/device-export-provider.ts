/**
 * The `device-export` provider of the ONVIF exporter. Everything the host supplies (the instance
 * list, the camera check, the servers) comes through `OnvifProviderDeps`, so the provider itself
 * is a thin, testable rule set: only cameras, one stable endpoint per (instance, device), an
 * unknown instance refused by name.
 */
import {
  deviceExportStatusInstanceOf,
  ExportInstanceUnknownError,
  type IDeviceExportProvider,
  type IScopedLogger,
} from '@dominevo/types'
import type { EndpointBook } from './endpoint-book.js'
import type { OnvifEndpointBody, OnvifInstanceBody } from './settings-schema.js'

export interface InstanceRuntimeStatus {
  readonly state: 'ok' | 'error'
  readonly error?: string
}

export interface OnvifInstanceRow {
  readonly id: string
  readonly body: OnvifInstanceBody
}

export interface OnvifProviderDeps {
  readonly addonId: string
  readonly logger: IScopedLogger
  readonly listInstances: () => Promise<readonly OnvifInstanceRow[]>
  readonly book: EndpointBook
  /** True when the device exists and is a camera. */
  readonly deviceKnown: (deviceId: number) => Promise<boolean>
  /** The device's own name, for a fresh endpoint; absent = a generic one. */
  readonly nameOf?: (deviceId: number) => Promise<string | null>
  readonly serve: (instance: OnvifInstanceRow, endpoint: OnvifEndpointBody) => Promise<void>
  readonly stop: (instanceId: string, deviceId: number) => Promise<void>
  readonly runtimeStatus: (instanceId: string) => InstanceRuntimeStatus
  /** The address an NVR adds, for the Export panel; null when not known yet. */
  readonly addressOf: (endpoint: OnvifEndpointBody) => string | null
  readonly exposedNameOf: (instanceId: string, deviceId: number) => Promise<string | null>
  readonly setExposedName: (
    instanceId: string,
    deviceId: number,
    name: string | null,
    dryRun: boolean,
  ) => Promise<void>
  readonly isOn?: (instanceId: string) => boolean
}

const CAMERA_KINDS: readonly string[] = ['camera']

function parseDeviceId(deviceId: string): number {
  const n = Number(deviceId)
  if (!Number.isInteger(n) || n <= 0)
    throw new Error(`export-onvif: "${deviceId}" is not a device id`)
  return n
}

export function createOnvifExportProvider(deps: OnvifProviderDeps): IDeviceExportProvider {
  const requireInstance = async (instanceId: string): Promise<OnvifInstanceRow> => {
    const row = (await deps.listInstances()).find((r) => r.id === instanceId)
    if (row === undefined) throw new ExportInstanceUnknownError(deps.addonId, instanceId)
    return row
  }

  /** The instances a READ names: the one asked for, or every enabled one (no id). A write names its own. */
  const instancesForRead = async (
    instanceId: string | undefined,
  ): Promise<readonly OnvifInstanceRow[]> => {
    if (instanceId !== undefined) return [await requireInstance(instanceId)]
    return (await deps.listInstances()).filter((r) => deps.isOn?.(r.id) ?? true)
  }

  const expose = async (instance: OnvifInstanceRow, rawDeviceId: string): Promise<void> => {
    const deviceId = parseDeviceId(rawDeviceId)
    if (!(await deps.deviceKnown(deviceId))) {
      deps.logger.warn('refused to expose a device that is not a camera or not found', {
        tags: { deviceId },
      })
      throw new Error(`export-onvif: device ${deviceId} is not a camera or was not found`)
    }
    const name =
      (await deps.exposedNameOf(instance.id, deviceId)) ??
      (await deps.nameOf?.(deviceId)) ??
      `Camera ${deviceId}`
    const endpoint = await deps.book.allocate({
      instanceId: instance.id,
      deviceId,
      name,
      basePort: instance.body.basePort,
    })
    await deps.serve(instance, endpoint)
    deps.logger.info('camera exposed over ONVIF', {
      tags: { deviceId },
      meta: { instanceId: instance.id, port: endpoint.port },
    })
  }

  return {
    getStatus: async (input) => {
      const rows = await instancesForRead(deviceExportStatusInstanceOf(input))
      const first = rows[0]
      if (first === undefined) return { linkState: 'unlinked', exposedDeviceCount: 0 }
      const perInstance = rows.map((row) => ({
        row,
        exposed: deps.book.list(row.id).filter((e) => e.exposed),
        runtime: deps.runtimeStatus(row.id),
      }))
      const failed = perInstance.find((p) => p.runtime.state === 'error')
      const devices = new Set(perInstance.flatMap((p) => p.exposed.map((e) => e.deviceId)))
      const firstExposed = perInstance[0]?.exposed ?? []
      const fields = firstExposed.flatMap((e) => {
        const address = deps.addressOf(e)
        return address === null ? [] : [{ label: e.name, value: address }]
      })
      return {
        linkState: failed !== undefined ? 'error' : devices.size > 0 ? 'linked' : 'unlinked',
        exposedDeviceCount: devices.size,
        ...(failed?.runtime.error !== undefined ? { error: failed.runtime.error } : {}),
        setup: {
          note: 'Add each address below to the NVR as an ONVIF camera, with this target username and password.',
          fields,
        },
      }
    },
    listInstances: async () =>
      (await deps.listInstances()).map((row) => ({
        instanceId: row.id,
        name: row.body.name,
        enabled: deps.isOn?.(row.id) ?? true,
        kind: 'onvif',
      })),
    listSupportedDeviceKinds: async ({ instanceId }) => {
      await instancesForRead(instanceId)
      return [...CAMERA_KINDS]
    },
    listExposedDevices: async ({ instanceId }) => {
      // A name is shown only when every instance holding the device agrees on it.
      const held = new Map<number, (string | null)[]>()
      for (const instance of await instancesForRead(instanceId)) {
        for (const endpoint of deps.book.list(instance.id)) {
          if (!endpoint.exposed) continue
          const names = held.get(endpoint.deviceId) ?? []
          names.push(await deps.exposedNameOf(instance.id, endpoint.deviceId))
          held.set(endpoint.deviceId, names)
        }
      }
      return [...held.entries()].map(([deviceId, names]) => {
        const first = names[0]
        const exposedName = first !== null && names.every((n) => n === first) ? first : null
        return {
          deviceId: String(deviceId),
          ...(exposedName !== null && exposedName !== undefined ? { exposedName } : {}),
        }
      })
    },
    exposeDevice: async ({ instanceId, deviceId, exposedName }) => {
      const instance = await requireInstance(instanceId)
      if (exposedName !== undefined) {
        await deps.setExposedName(instance.id, parseDeviceId(deviceId), exposedName, false)
      }
      await expose(instance, deviceId)
    },
    unexposeDevice: async ({ instanceId, deviceId, forgetPairing }) => {
      const instance = await requireInstance(instanceId)
      const id = parseDeviceId(deviceId)
      await deps.stop(instance.id, id)
      if (forgetPairing === true) await deps.book.release(instance.id, id)
      else await deps.book.setExposed(instance.id, id, false)
      deps.logger.info('camera no longer exposed over ONVIF', {
        tags: { deviceId: id },
        meta: { instanceId: instance.id },
      })
    },
    setExposedName: async ({ instanceId, deviceId, name, dryRun }) => {
      const instance = await requireInstance(instanceId)
      await deps.setExposedName(instance.id, parseDeviceId(deviceId), name, dryRun === true)
    },
  }
}
