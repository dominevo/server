/**
 * The record kind of the event-fire ledger (D1159). Declared by the device-history
 * addon (owner stamp `device-history`) in the `events` file: one row per burst of
 * fires of one event of a device, swept by the device-history retention pass under
 * the `transitionDays` setting, with the command ledger - the engine does nothing
 * on its own.
 *
 * Kept in a module with no side effects: the records guards import it.
 */
import type { z } from 'zod'
import { defineRecordKinds, DeviceEventFireSchema, type DefinedRecordKind } from '@dominevo/types'

export const DEVICE_EVENT_FIRES_KIND = 'device-event-fires'

const _deviceEventFiresRecordKinds = defineRecordKinds({
  'device-event-fires': {
    schema: DeviceEventFireSchema,
    class: 'ledger',
    database: 'events',
    writeTrigger:
      'a device fires an event (a button press): one row when a burst of the same event opens, rewritten at most once per flush interval while the burst grows',
    device: 'required',
    at: 'required',
    // Read by the admin clean-up listing: a count grouped by device needs a declared index.
    indexes: [{ name: 'device', fields: ['deviceId'] }],
    retention: {
      owner: 'device-history',
      reason:
        'swept by the device-history retention pass under the transitionDays setting (default 365 days), with the command ledger',
    },
    deviceRemoval: 'delete',
  },
})

export type DeviceEventFiresRecordKindsMap = {
  readonly 'device-event-fires': DefinedRecordKind<z.ZodType<z.infer<typeof DeviceEventFireSchema>>>
}

export const deviceEventFiresRecordKinds: DeviceEventFiresRecordKindsMap =
  _deviceEventFiresRecordKinds
