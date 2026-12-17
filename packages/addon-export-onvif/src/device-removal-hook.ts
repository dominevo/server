/**
 * export-onvif's `device-removal-hook` (D865): a device deleted from the hub takes its ONVIF
 * endpoint with it — the servers stop and the book gives the port, MAC and uuid back. A plain
 * unexpose KEEPS the endpoint so the NVR recognises the camera when it returns.
 */
import { carryExposedName, type ExposedNameStore } from '@dominevo/types'
import type {
  DeviceDataEntry,
  DeviceRepointedReference,
  DeviceRepointInput,
  DeviceRepointResult,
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
  /** The per-device store the instances' exposed names live in; a moved endpoint keeps its name. */
  readonly names?: ExposedNameStore
  readonly stop: (instanceId: string, deviceId: number) => Promise<void>
}

export type OnvifRemovalHook = IDeviceRemovalHookProvider &
  Required<Pick<IDeviceRemovalHookProvider, 'repointDeviceReferences'>>

export function createOnvifRemovalHook(deps: OnvifRemovalDeps): OnvifRemovalHook {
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
    repointDeviceReferences: async (input: DeviceRepointInput): Promise<DeviceRepointResult> => {
      const { fromDeviceId: from, toDeviceId: to, dryRun } = input
      const log = deps.logger.withTags({ deviceId: from })
      const held = deps.book.listAll().filter((e) => e.deviceId === from)
      const refOf = (instanceId: string): Omit<DeviceRepointedReference, 'outcome' | 'detail'> => ({
        kind: 'export',
        owner: 'export-onvif',
        refId: `${instanceId}:${from}`,
        label: `ONVIF endpoint of instance ${instanceId}`,
      })
      const KEPT = 'the endpoint keeps its port, MAC and uuid, so an NVR still recognises it'
      if (dryRun) {
        return {
          read: 'ok',
          error: null,
          references: held.map((e) => ({
            ...refOf(e.instanceId),
            outcome: 'would-repoint' as const,
            detail: KEPT,
          })),
        }
      }
      try {
        for (const e of held) await deps.stop(e.instanceId, from)
        const moved = await deps.book.moveDevice(from, to)
        for (const m of moved) {
          if (deps.names !== undefined) {
            await carryExposedName(deps.names, m.instanceId, from, to).catch((err: unknown) => {
              log.warn('ONVIF exposed name NOT carried', {
                meta: { instanceId: m.instanceId, to, error: String(err) },
              })
            })
          }
          log.info('ONVIF endpoint re-pointed', {
            meta: { instanceId: m.instanceId, to, merged: m.merged },
          })
        }
        return {
          read: 'ok',
          error: null,
          references: moved.map((m) => ({
            ...refOf(m.instanceId),
            outcome: m.merged ? ('merged' as const) : ('repointed' as const),
            detail: m.merged ? 'the target already had an endpoint, kept' : KEPT,
          })),
        }
      } catch (err: unknown) {
        log.warn('ONVIF endpoints NOT re-pointed', { meta: { to, error: String(err) } })
        return {
          read: 'ok',
          error: null,
          references: held.map((e) => ({
            ...refOf(e.instanceId),
            outcome: 'cannot-repoint' as const,
            detail: err instanceof Error ? err.message : String(err),
          })),
        }
      }
    },
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> =>
      deps.book.listAll().map((e) => ({ store: 'onvif-endpoint', deviceId: e.deviceId, count: 1 })),
  }
}
