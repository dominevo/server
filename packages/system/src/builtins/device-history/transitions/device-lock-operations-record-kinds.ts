/**
 * The record kind of the lock-operations ledger (planning#1234). Declared by the device-history
 * addon (owner stamp `device-history`) in the `events` file: one row per operation a lock
 * reported about itself, written when the slice's `lastOperation.at` advances, swept by the
 * device-history retention pass under the `transitionDays` setting.
 *
 * Kept in a module with no side effects: the records guards import it.
 */
import type { z } from 'zod'
import {
  defineRecordKinds,
  DeviceLockOperationSchema,
  type DefinedRecordKind,
} from '@dominevo/types'

export const DEVICE_LOCK_OPERATIONS_KIND = 'device-lock-operations'

const _deviceLockOperationsRecordKinds = defineRecordKinds({
  'device-lock-operations': {
    schema: DeviceLockOperationSchema,
    class: 'ledger',
    database: 'events',
    writeTrigger:
      "a lock reports an operation (the slice's lastOperation.at advanced): one row per operation, idempotent on the device and the moment",
    device: 'required',
    at: 'required',
    indexes: [{ name: 'device', fields: ['deviceId'] }],
    retention: {
      owner: 'device-history',
      reason:
        'swept by the device-history retention pass under the transitionDays setting (default 365 days), with the command ledger',
    },
    deviceRemoval: 'delete',
  },
})

export type DeviceLockOperationsRecordKindsMap = {
  readonly 'device-lock-operations': DefinedRecordKind<
    z.ZodType<z.infer<typeof DeviceLockOperationSchema>>
  >
}

export const deviceLockOperationsRecordKinds: DeviceLockOperationsRecordKindsMap =
  _deviceLockOperationsRecordKinds
