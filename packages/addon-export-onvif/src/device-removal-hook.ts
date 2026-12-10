/**
 * export-onvif's `device-removal-hook` (D865): a device deleted from the hub takes its ONVIF
 * endpoint with it — the servers stop and the book gives the port, MAC and uuid back. A plain
 * unexpose KEEPS the endpoint so the NVR recognises the camera when it returns.
 */
import type {
  DeviceDataEntry,
  DeviceUseResult,
  DeviceRemovedInput,
  DeviceRemovedResult,
  IDeviceRemovalHookProvider,
  IScopedLogger,
} from '@dominevo/types'
import type { EndpointBook } from './endpoint-book.js'

export interface OnvifRemovalDeps {
  readonly logger: IScopedLogger
  readonly book: EndpointBook
  /** Stop whatever serves the pair; a pair that does not run is fine. */
  readonly stop: (instanceId: string, deviceId: number) => Promise<void>
}

export function createOnvifRemovalHook(deps: OnvifRemovalDeps): IDeviceRemovalHookProvider {
  return {
    onDeviceRemoved: async (input: DeviceRemovedInput): Promise<DeviceRemovedResult> => {
      const log = deps.logger.withTags({ deviceId: input.deviceId })
      const held = deps.book.listAll().filter((e) => e.deviceId === input.deviceId)
      for (const endpoint of held) await deps.stop(endpoint.instanceId, endpoint.deviceId)
      const released = await deps.book.forgetDevice(input.deviceId)
      if (released > 0)
        log.info('ONVIF endpoints released: the device was removed', { meta: { released } })
      return { counts: { 'onvif-endpoints': released } }
    },
    describeDeviceUse: async ({ deviceId }): Promise<DeviceUseResult> => {
      try {
        return {
          read: 'ok',
          error: null,
          references: deps.book
            .listAll()
            .filter((e) => e.deviceId === deviceId)
            .map((e) => ({
              kind: 'export' as const,
              owner: 'export-onvif',
              refId: `${e.instanceId}:${e.deviceId}`,
              label: `ONVIF endpoint of instance ${e.instanceId}`,
              effect: 'deleted-with-device' as const,
            })),
        }
      } catch (err: unknown) {
        return {
          read: 'failed',
          error: err instanceof Error ? err.message : String(err),
          references: [],
        }
      }
    },
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> =>
      deps.book.listAll().map((e) => ({ store: 'onvif-endpoint', deviceId: e.deviceId, count: 1 })),
  }
}
