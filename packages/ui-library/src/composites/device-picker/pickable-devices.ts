/**
 * The picker's device read: the `pickable-entities` source asked for devices
 * only (planning#1348). A device list the source could not read THROWS, so the
 * callers see a failed read — never an empty fleet that reads as "no devices"
 * (D315).
 */
import type { PickableEntity } from '@dominevo/types'
import type { SystemTrpcClient } from '../../contexts/system-context.js'

export type PickableDevice = Extract<PickableEntity, { kind: 'device' }>

export class PickableDevicesUnreadableError extends Error {
  constructor() {
    super('the device list could not be read')
    this.name = 'PickableDevicesUnreadableError'
  }
}

export async function readPickableDevices(
  trpcClient: SystemTrpcClient,
): Promise<readonly PickableDevice[]> {
  const answer = await trpcClient.pickableEntities.list.query({ kinds: ['device'] })
  if (answer.unreadable.includes('device')) throw new PickableDevicesUnreadableError()
  return answer.entries.flatMap((entry) => (entry.kind === 'device' ? [entry] : []))
}
