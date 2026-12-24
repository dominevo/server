/**
 * The `device-removal-hook` of the dashboards (planning#765, D865): a removed device leaves every
 * dashboard and the revision rises. Driven by the call or by a tombstone, never by absence.
 *
 * `repointDeviceReferences` is left out on purpose: moving a widget onto another device would open
 * that device to everybody the dashboard is shared with, and nobody would have checked it. The
 * caller reports `not-implemented`.
 */
import { type DeviceReference, errMsg, type IDeviceRemovalHookProvider } from '@dominevo/types'
import type { DashboardsService } from './dashboards-service.js'

const OWNER = 'local-auth'
const STORE = 'dashboards'

export type DashboardRemovalSource = Pick<
  DashboardsService,
  'removeDevice' | 'naming' | 'deviceCounts'
>

export function dashboardRemovalHook(source: DashboardRemovalSource): IDeviceRemovalHookProvider {
  return {
    onDeviceRemoved: async ({ deviceId }) => ({
      counts: { [STORE]: await source.removeDevice(deviceId) },
    }),
    listDeviceData: async () =>
      [...(await source.deviceCounts())]
        // Device 0 is legal in a document but no device has it.
        .filter(([deviceId]) => deviceId > 0)
        .toSorted(([a], [b]) => a - b)
        .map(([deviceId, count]) => ({ store: STORE, deviceId, count })),
    describeDeviceUse: async ({ deviceId }) => {
      try {
        const references = (await source.naming(deviceId)).map(
          ({ data }): DeviceReference => ({
            kind: 'dashboard',
            owner: OWNER,
            refId: data.id,
            label: data.content.title,
            effect: 'rewritten',
          }),
        )
        return { read: 'ok', error: null, references }
      } catch (error: unknown) {
        return { read: 'failed', error: errMsg(error), references: [] }
      }
    },
  }
}
