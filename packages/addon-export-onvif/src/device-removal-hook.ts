/**
 * export-onvif's `device-removal-hook` (D865): a device deleted from the hub takes its ONVIF
 * endpoint with it — the servers stop and the book gives the port, MAC and uuid back. A plain
 * unexpose KEEPS the endpoint so the NVR recognises the camera when it returns.
 */
import {
  carryExposedName,
  type ExposedNameStore,
  repointSelector,
  selectionEcho,
} from '@dominevo/types'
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
import type { OnvifEndpointBody } from './settings-schema.js'

export interface OnvifRemovalDeps {
  readonly logger: IScopedLogger
  readonly book: EndpointBook
  /** The per-device store the instances' exposed names live in; a moved endpoint keeps its name. */
  readonly names?: ExposedNameStore
  /** Stop whatever serves the pair; a pair that does not run is fine. */
  readonly stop: (instanceId: string, deviceId: number) => Promise<void>
  /**
   * Start the servers of one endpoint, the way an operator expose does (a no-op when its instance
   * is off). Called for an endpoint that moved onto the target, and for one the move left behind.
   */
  readonly serve?: (instanceId: string, endpoint: OnvifEndpointBody) => Promise<void>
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
      const refOf = (instanceId: string): Omit<DeviceRepointedReference, 'outcome' | 'detail'> => ({
        kind: 'export',
        owner: 'export-onvif',
        refId: `${instanceId}:${from}`,
        label: `ONVIF endpoint of instance ${instanceId}`,
      })
      const selects = repointSelector(input)
      const held = deps.book
        .listAll()
        .filter((e) => e.deviceId === from && selects(refOf(e.instanceId)))
      /** Serve an endpoint again; the reason it did not start, or null. Never throws. */
      const serveQuietly = async (
        instanceId: string,
        endpoint: OnvifEndpointBody,
        deviceId: number,
      ): Promise<string | null> => {
        if (deps.serve === undefined) return null
        try {
          await deps.serve(instanceId, endpoint)
          return null
        } catch (err: unknown) {
          log.warn('ONVIF endpoint servers did not start after the re-point', {
            tags: { deviceId },
            meta: { instanceId, error: String(err) },
          })
          return err instanceof Error ? err.message : String(err)
        }
      }
      const KEPT = 'the endpoint keeps its port, MAC and uuid, so an NVR still recognises it'
      if (dryRun) {
        return {
          read: 'ok',
          error: null,
          references: held.map((e) => ({
            ...refOf(e.instanceId),
            outcome: 'would-repoint' as const,
            detail: KEPT,
            keepsIdentity: true,
          })),
          ...selectionEcho(input),
        }
      }
      // Which instances already held the target: their endpoint was kept, `from`'s was released.
      const heldTarget = new Set(
        held.filter((e) => deps.book.get(e.instanceId, to) !== undefined).map((e) => e.instanceId),
      )
      let failure: unknown = null
      try {
        for (const e of held) await deps.stop(e.instanceId, from)
        await deps.book.moveDevice(
          from,
          to,
          held.map((e) => e.instanceId),
        )
      } catch (err: unknown) {
        failure = err
        log.warn('ONVIF endpoints NOT all re-pointed', { meta: { to, error: String(err) } })
      }
      const failureText =
        failure === null ? '' : failure instanceof Error ? failure.message : String(failure)
      const references: DeviceRepointedReference[] = []
      for (const e of held) {
        // The book is the truth of what moved: a move that threw midway left some rows behind.
        const left = deps.book.get(e.instanceId, from)
        if (left !== undefined) {
          // Stopped for the move and left where it was: serve it again under the old device.
          await serveQuietly(e.instanceId, left, from)
          references.push({
            ...refOf(e.instanceId),
            outcome: 'cannot-repoint',
            detail: failureText,
          })
          continue
        }
        const merged = heldTarget.has(e.instanceId)
        if (deps.names !== undefined) {
          await carryExposedName(deps.names, e.instanceId, from, to).catch((err: unknown) => {
            log.warn('ONVIF exposed name NOT carried', {
              meta: { instanceId: e.instanceId, to, error: String(err) },
            })
          })
        }
        // A merged target kept its own endpoint, which was never stopped; a moved one serves anew.
        const target = deps.book.get(e.instanceId, to)
        const started =
          merged || target === undefined ? null : await serveQuietly(e.instanceId, target, from)
        log.info('ONVIF endpoint re-pointed', {
          meta: { instanceId: e.instanceId, to, merged },
        })
        references.push({
          ...refOf(e.instanceId),
          outcome: merged ? 'merged' : 'repointed',
          detail: merged
            ? 'the target already had an endpoint, kept'
            : started === null
              ? KEPT
              : `${KEPT}; but its servers did not start: ${started}`,
          keepsIdentity: true,
        })
      }
      return { read: 'ok', error: null, references, ...selectionEcho(input) }
    },
    listDeviceData: async (): Promise<readonly DeviceDataEntry[]> =>
      deps.book.listAll().map((e) => ({ store: 'onvif-endpoint', deviceId: e.deviceId, count: 1 })),
  }
}
