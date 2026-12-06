import type { CcuActionDeps, CcuFacade } from './ccu-facade.js'
import { errorText, requireFacade } from './ccu-facade.js'
import { keyChannelsForDevice, withKeyChannels } from './ccu-button-events.js'
import { toCcuDeviceRow } from './ccu-device-rows.js'
import { revalidateCcuNames } from './ccu-names-revalidate.js'
import type { CcuDeviceRow } from './ccu-schemas.js'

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
    }): Promise<{ devices: CcuDeviceRow[] }> => {
      const facade = requireFacade(deps, input.integrationId)
      revalidateCcuNames(deps, input.integrationId, facade)
      const adopted = await deps.adoptedAddresses(input.integrationId)
      const inbox = await readInbox(deps, input.integrationId, facade)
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
      return { devices }
    },
  }
}
