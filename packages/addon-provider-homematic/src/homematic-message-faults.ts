import type { DeviceFault } from '@dominevo/types'
import type { HmSysVar } from 'nodehomematic'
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
 * The faults the CCU's service messages stand for, on the GATEWAY:
 * - a service message of a device that is not adopted is `<address>:<flag>`, the
 *   severity of the table an adopted device's MAINTENANCE flags use (anything
 *   not in it is a warning);
 * - a service message with no device (a CCU-level one) is `ccu:<flag or name>`.
 * A service message of an adopted device stays on that device.
 *
 * An unadopted `<address>:UNREACH` sits beside `radio-unreachable` on purpose:
 * that one says several radio devices dropped together, this one names a device.
 */
export function messageFaultCandidates(
  messages: readonly ServiceMessage[],
  adopted: ReadonlySet<string>,
): Map<string, DeviceFault> {
  const out = new Map<string, DeviceFault>()
  for (const message of messages) {
    if (message.address === null) {
      const subject = message.type ?? message.name
      if (subject === null) continue
      const rule = message.type === null ? null : maintenanceRuleOf(message.type, true)
      const code = `ccu:${message.type === null ? subject : message.type.toUpperCase()}`
      out.set(code, {
        code,
        label: `CCU: ${rule === null ? humanFlag(subject) : toFault(rule).label}`,
        severity: rule === null ? 'warning' : rule.severity,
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

/**
 * The ALARM-type system variables that are on, as gateway errors `alarm:<name>`.
 * The WatchDog ones are skipped: the gateway already reports them under their own codes.
 */
export function alarmFaultCandidates(vars: readonly HmSysVar[]): Map<string, DeviceFault> {
  const out = new Map<string, DeviceFault>()
  for (const variable of vars) {
    if (variable.type !== 'ALARM' || variable.value !== true) continue
    if (watchdogRuleOf(variable.name) !== null) continue
    const code = `alarm:${variable.name}`
    out.set(code, { code, label: `CCU alarm: ${variable.name}`, severity: 'error' })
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
