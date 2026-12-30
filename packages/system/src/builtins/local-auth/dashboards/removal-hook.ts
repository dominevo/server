/**
 * The `device-removal-hook` of the dashboards (planning#765, D865): a removed device leaves every
 * dashboard and the revision rises. Driven by the call or by a tombstone, never by absence.
 *
 * `repointDeviceReferences` is left out on purpose: moving a widget onto another device would open
 * that device to everybody the dashboard is shared with, and nobody would have checked it. The
 * caller reports `not-implemented`. The people who were given the device itself are named beside the
 * dashboards for the same reason: the caller says who loses it before it converts anything.
 */
import { type DeviceReference, errMsg, type IDeviceRemovalHookProvider } from '@dominevo/types'
import type { PeopleGivenDevice } from '../device-access-use.js'
import type { DashboardsService } from './dashboards-service.js'

const OWNER = 'local-auth'
const STORE = 'dashboards'

export type DashboardRemovalSource = Pick<
  DashboardsService,
  'removeDevice' | 'naming' | 'deviceCounts'
>

export function dashboardRemovalHook(
  source: DashboardRemovalSource,
  peopleGiven: PeopleGivenDevice,
): IDeviceRemovalHookProvider {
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
        const [naming, people] = await Promise.all([source.naming(deviceId), peopleGiven(deviceId)])
        const dashboards = naming.map(
          ({ id, title }): DeviceReference => ({
            kind: 'dashboard',
            owner: OWNER,
            refId: id,
            label: title,
            effect: 'rewritten',
          }),
        )
        // A removed device leaves a grant that gives nothing; nobody takes it back.
        const access = people.map(
          ({ id, name }): DeviceReference => ({
            kind: 'access',
            owner: OWNER,
            refId: id,
            label: name,
            effect: 'kept',
          }),
        )
        return { read: 'ok', error: null, references: [...dashboards, ...access] }
      } catch (error: unknown) {
        return { read: 'failed', error: errMsg(error), references: [] }
      }
    },
  }
}
