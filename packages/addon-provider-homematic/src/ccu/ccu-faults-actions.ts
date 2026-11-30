import type { LogTags } from '@dominevo/types'
import type { HmDevice, HmValue } from 'nodehomematic'
import {
  WATCHDOG_CLEAR_VALUE,
  isWatchdogKey,
  maintenanceFaultReading,
  watchdogVariableName,
} from '../homematic-fault-mapping.js'
import type { CcuActionDeps, CcuFacade } from './ccu-facade.js'
import { errorText, requireConfirmed, requireFacade } from './ccu-facade.js'
import { maintenanceChannel } from './ccu-device-rows.js'
import type {
  AcknowledgeAllResult,
  CcuFault,
  CcuFaultRow,
  CcuFaultsResult,
  ServiceMessage,
} from './ccu-schemas.js'

interface AckAllInput {
  readonly integrationId: string
  readonly confirmed: boolean
}
interface ResetWatchdogInput extends AckAllInput {
  readonly key: string
}

/**
 * Log tags of a write: the gateway device when one is adopted. A CCU whose
 * gateway was never adopted has no device id to give, so its lines carry the
 * integration id instead and can still be grouped per CCU.
 */
function gatewayTags(deps: CcuActionDeps, integrationId: string): LogTags {
  const deviceId = deps.gatewayDeviceId?.(integrationId) ?? null
  return deviceId === null ? { integrationId } : { deviceId, integrationId }
}

/** What the CCU page shows for a write: the fresh hub state, then the gateway's re-read faults. */
async function publishAfterWrite(
  deps: CcuActionDeps,
  facade: CcuFacade,
  integrationId: string,
): Promise<void> {
  // `setSystemVariable` / an acknowledgement do not touch the library's local snapshot.
  await facade.refreshHub()
  await deps.refreshGateway?.(integrationId)
}

/** The text an operator recognises a service message by. */
function messageLabel(message: ServiceMessage): string {
  return [message.type, message.name ?? message.address].filter((part) => part !== null).join(' · ')
}

/** A device's MAINTENANCE channel as the parameter map the fault mapping reads. */
function maintenanceValues(device: HmDevice): Map<string, HmValue> {
  const values = new Map<string, HmValue>()
  for (const point of maintenanceChannel(device)?.dataPoints ?? []) {
    values.set(point.parameter, point.value)
  }
  return values
}

type MessageStamp = Pick<ServiceMessage, 'address' | 'type' | 'timestamp'>

/** When the CCU raised a fault: the timestamp of its service message of the same code, else unknown. */
export function faultSince(
  address: string,
  code: string,
  messages: readonly MessageStamp[],
): number | null {
  const found = messages.find(
    (message) =>
      message.address !== null &&
      (message.address === address || message.address.startsWith(`${address}:`)) &&
      message.type === code &&
      message.timestamp !== null,
  )
  return found?.timestamp ?? null
}

/**
 * The active faults Dominevo derives from the CCU: the same pure mapping that
 * fills a device's `error` cap, read from the facade's cached MAINTENANCE values.
 * A device whose flags the CCU has not reported is UNKNOWN: it is not a fault
 * row but is named in `unreported`, so no caller reads it as "no fault". Only the `since` lookup is best effort; the device read
 * itself throws, so the page shows its warning instead of an empty list.
 */
export function buildCcuFaultHandlers(deps: CcuActionDeps) {
  return {
    listCcuFaults: async (input: { readonly integrationId: string }): Promise<CcuFaultsResult> => {
      const facade = requireFacade(deps, input.integrationId)
      const adopted = await deps.adoptedAddresses(input.integrationId)
      const messages = await facade.serviceMessages().catch((error: unknown) => {
        deps.logger.warn('listCcuFaults: service messages unreadable, fault start times omitted', {
          tags: gatewayTags(deps, input.integrationId),
          meta: { integrationId: input.integrationId, error: errorText(error) },
        })
        return []
      })
      const now = Date.now()
      const faults: CcuFaultRow[] = []
      const unreported: string[] = []
      for (const device of facade.devices()) {
        const reading = maintenanceFaultReading(maintenanceValues(device), now)
        if (reading.active === null) {
          unreported.push(device.address)
          continue
        }
        const readingFaults = reading.faults ?? []
        const principal = readingFaults[0]
        if (reading.active !== true || principal === undefined) continue
        const all: CcuFault[] = readingFaults.map((fault) => ({
          code: fault.code,
          label: fault.label,
          severity: fault.severity,
        }))
        faults.push({
          address: device.address,
          name: device.name ?? null,
          deviceId: adopted.get(device.address) ?? null,
          severity: principal.severity,
          code: principal.code,
          label: principal.label,
          since: faultSince(device.address, principal.code, messages),
          faults: all,
        })
      }
      faults.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
      const reported = deps.gatewayFaults?.(input.integrationId) ?? null
      const gatewayFaults: CcuFault[] | null =
        reported === null
          ? null
          : reported.map((fault) => ({
              code: fault.code,
              label: fault.label,
              severity: fault.severity,
            }))
      return { faults, unreported, gatewayFaults }
    },

    acknowledgeAllServiceMessages: async (input: AckAllInput): Promise<AcknowledgeAllResult> => {
      requireConfirmed(input.confirmed)
      const facade = requireFacade(deps, input.integrationId)
      const tags = gatewayTags(deps, input.integrationId)
      const all = await facade.serviceMessages().catch((error: unknown) => {
        deps.logger.warn('Homematic: service messages unreadable, nothing acknowledged', {
          tags,
          meta: { integrationId: input.integrationId, error: errorText(error) },
        })
        throw error
      })
      const pending = all.filter((message) => message.acknowledgeable)
      let acknowledged = 0
      const failures: { id: string; label: string; error: string }[] = []
      for (const message of pending) {
        try {
          await facade.acknowledgeServiceMessage(message.id)
          acknowledged += 1
        } catch (error: unknown) {
          failures.push({ id: message.id, label: messageLabel(message), error: errorText(error) })
        }
      }
      for (const failure of failures) {
        deps.logger.warn('Homematic: service message not acknowledged', {
          tags,
          meta: {
            integrationId: input.integrationId,
            messageId: failure.id,
            message: failure.label,
            error: failure.error,
          },
        })
      }
      deps.logger.info('Homematic: acknowledged all acknowledgeable service messages', {
        tags,
        meta: { integrationId: input.integrationId, acknowledged, failed: failures.length },
      })
      if (acknowledged > 0) await publishAfterWrite(deps, facade, input.integrationId)
      return { acknowledged, failures }
    },

    resetWatchdogFault: async (input: ResetWatchdogInput): Promise<{ ok: true }> => {
      requireConfirmed(input.confirmed)
      const facade = requireFacade(deps, input.integrationId)
      const tags = gatewayTags(deps, input.integrationId)
      if (!isWatchdogKey(input.key)) {
        throw new Error(`${input.key} is not a WatchDog alarm; only WatchDog alarms can be reset`)
      }
      const name = watchdogVariableName(facade.systemVariables(), input.key)
      if (name === null) {
        throw new Error(`The CCU has no system variable for the WatchDog alarm ${input.key}`)
      }
      try {
        await facade.setSystemVariable(name, WATCHDOG_CLEAR_VALUE)
      } catch (error: unknown) {
        deps.logger.warn('Homematic: WatchDog alarm reset failed', {
          tags,
          meta: { integrationId: input.integrationId, variable: name, error: errorText(error) },
        })
        throw error
      }
      deps.logger.info('Homematic: WatchDog alarm reset', {
        tags,
        meta: { integrationId: input.integrationId, variable: name },
      })
      await publishAfterWrite(deps, facade, input.integrationId)
      return { ok: true }
    },
  }
}
