import type { CcuActionDeps, CcuFacade } from './ccu-facade.js'
import { errorText, requireFacade } from './ccu-facade.js'
import { keyChannelsForDevice, withKeyChannels } from './ccu-button-events.js'
import { toCcuDeviceRow } from './ccu-device-rows.js'
import { revalidateCcuNames } from './ccu-names-revalidate.js'
import type { CcuDevicesResult } from './ccu-schemas.js'

/**
 * The addresses in the CCU inbox, or `null` when the CCU could not be asked (a device is then
 * `inbox: null`, unknown, never "not in the inbox"). The list still answers: inbox is not health.
 */
async function readInbox(
  deps: CcuActionDeps,
  integrationId: string,
  facade: CcuFacade,
): Promise<ReadonlySet<string> | null> {
  const failing = inboxReadFailing.get(deps.logger) ?? new Set<string>()
  inboxReadFailing.set(deps.logger, failing)
  try {
    const addresses = new Set(await facade.inboxAddresses())
    if (failing.delete(integrationId)) {
      deps.logger.info('Homematic: the CCU inbox can be read again', { meta: { integrationId } })
    }
    return addresses
  } catch (error: unknown) {
    // The list is polled: say it once per change of state, not on every poll.
    if (!failing.has(integrationId)) {
      failing.add(integrationId)
      deps.logger.warn('Homematic: could not read the CCU inbox', {
        meta: { integrationId, error: errorText(error) },
      })
    }
    return null
  }
}

/** Per logger (one per addon), the integrations whose last inbox read failed: log on the change only. */
const inboxReadFailing = new WeakMap<object, Set<string>>()

/** The CCU device list: every device the CCU knows, with its radio and maintenance health. */
export function buildCcuDevicesHandlers(deps: CcuActionDeps) {
  return {
    listCcuDevices: async (input: {
      readonly integrationId: string
    }): Promise<CcuDevicesResult> => {
      const facade = deps.facade(input.integrationId)
      if (facade === null) {
        // A known integration that is not connected was never read: that is not "no devices".
        if (deps.integrations().some((item) => item.integrationId === input.integrationId)) {
          return {
            devices: [],
            devicesRead: 'not-read',
            devicesError: `Homematic integration ${input.integrationId} is not connected`,
          }
        }
        requireFacade(deps, input.integrationId)
        return { devices: [], devicesRead: 'not-read', devicesError: 'not connected' }
      }
      revalidateCcuNames(deps, input.integrationId, facade)
      const adopted = await deps.adoptedAddresses(input.integrationId)
      const inbox = await readInbox(deps, input.integrationId, facade)
      try {
        const devices = await Promise.all(
          facade.devices().map(async (device) => {
            const links = await keyChannelsForDevice(deps, input.integrationId, device, adopted)
            return {
              ...withKeyChannels(toCcuDeviceRow(device), links),
              deviceId: adopted.get(device.address) ?? null,
              inbox: inbox === null ? null : inbox.has(device.address),
              imageRef: deps.deviceImageRef?.(input.integrationId, device.type) ?? null,
            }
          }),
        )
        return { devices, devicesRead: 'ok', devicesError: null }
      } catch (error: unknown) {
        deps.logger.warn('Homematic: could not read the CCU device list', {
          meta: { integrationId: input.integrationId, error: errorText(error) },
        })
        return { devices: [], devicesRead: 'failed', devicesError: errorText(error) }
      }
    },
  }
}
