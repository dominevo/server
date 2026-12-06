import type { DeviceFault } from '@dominevo/types'
import type { ServiceMessage } from './ccu/ccu-schemas.js'
import { maintenanceRuleOf, toFault, watchdogRuleOf } from './homematic-fault-mapping.js'

/**
 * A gateway fault from a CCU message opens only after it has been present this
 * long, so a device that drops out and returns within seconds never notifies.
 */
export const MESSAGE_FAULT_HOLD_MS = 30_000

/** The device address of a message, without a channel suffix. */
function baseAddress(address: string): string {
  const colon = address.indexOf(':')
  return colon < 0 ? address : address.slice(0, colon)
}

function humanFlag(type: string): string {
  return type.toLowerCase().replace(/_/g, ' ')
}

/**
 * The faults the CCU's own messages stand for, on the GATEWAY:
 * - an ALARM message (no device address) is an error, unless it is one of the
 *   WatchDog variables, which the gateway already reports under their own code;
 * - a SERVICE message of a device that is not adopted is `<address>:<flag>`, the
 *   severity of the table an adopted device's MAINTENANCE flags use.
 * A service message of an adopted device stays on that device.
 */
export function messageFaultCandidates(
  messages: readonly ServiceMessage[],
  adopted: ReadonlySet<string>,
): Map<string, DeviceFault> {
  const out = new Map<string, DeviceFault>()
  for (const message of messages) {
    if (message.address === null) {
      const subject = message.name ?? message.id
      if (message.name !== null && watchdogRuleOf(message.name) !== null) continue
      out.set(`alarm:${subject}`, {
        code: `alarm:${subject}`,
        label: `CCU alarm: ${subject}`,
        severity: 'error',
      })
      continue
    }
    const address = baseAddress(message.address)
    if (adopted.has(address) || message.type === null) continue
    const rule = maintenanceRuleOf(message.type, true)
    const code = `${address}:${message.type.toUpperCase()}`
    const flag = rule === null ? humanFlag(message.type) : toFault(rule).label
    out.set(code, {
      code,
      label: `${message.name ?? address}: ${flag}`,
      severity: rule === null ? 'warning' : rule.severity,
    })
  }
  return out
}

export interface MessageFaultChange {
  readonly raised: readonly DeviceFault[]
  readonly resolved: readonly DeviceFault[]
}

/**
 * The hold and the memory of the message faults. `observe` is called with a
 * read that ANSWERED; a read that failed is simply not observed, so the open
 * faults stay (D49).
 */
export class MessageFaultTracker {
  readonly #firstSeen = new Map<string, number>()
  readonly #open = new Map<string, DeviceFault>()
  #answered = false

  /** Whether any read has answered yet; before that the source is UNKNOWN. */
  get answered(): boolean {
    return this.#answered
  }

  /** The faults currently open. */
  open(): DeviceFault[] {
    return [...this.#open.values()]
  }

  observe(candidates: ReadonlyMap<string, DeviceFault>, now: number): MessageFaultChange {
    this.#answered = true
    const raised: DeviceFault[] = []
    const resolved: DeviceFault[] = []
    for (const code of [...this.#firstSeen.keys()]) {
      if (candidates.has(code)) continue
      this.#firstSeen.delete(code)
      const was = this.#open.get(code)
      if (was !== undefined) {
        this.#open.delete(code)
        resolved.push(was)
      }
    }
    for (const [code, fault] of candidates) {
      const first = this.#firstSeen.get(code) ?? now
      this.#firstSeen.set(code, first)
      if (this.#open.has(code)) {
        this.#open.set(code, fault)
        continue
      }
      if (now - first >= MESSAGE_FAULT_HOLD_MS) {
        this.#open.set(code, fault)
        raised.push(fault)
      }
    }
    return { raised, resolved }
  }
}
