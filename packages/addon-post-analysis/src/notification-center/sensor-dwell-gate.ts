/**
 * The FRESH read of a dwell rule's gates (planning#1145 slice 6): the `deviceState`
 * word AND the `deviceReading` number, read from the devices themselves — never
 * from the cache the engine answers an event with, which can be a tick old.
 *
 * The dwell host asks this BEFORE it counts a notice as sent: a notice the engine
 * would refuse must not burn the episode's only first notice. Each read is also
 * handed to the engine's own caches (`noteState`, `noteSlices`) so the engine's
 * verdict on the notice that follows is the verdict this read just reached.
 *
 * Three answers: `true` (every gate passes), `false` (one gate read and refused),
 * `null` (nothing was refused but something could not be read — D393). A rule with
 * no gate is `true`. `false` outranks `null`: a gate that read false is a fact.
 */
import {
  type IScopedLogger,
  type NcReadingSlices,
  type NcRule,
  readingGateOf,
  serviceGateOf,
} from '@dominevo/types'
import type { NcDeviceStateLookup, NcServiceGateLookup } from './rule-engine.js'

export interface DwellGateDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly readDeviceStates?: (ids: readonly number[]) => Promise<ReadonlyMap<number, string>>
  readonly readSlices?: (deviceId: number) => Promise<NcReadingSlices | null>
  /** The engine's `deviceState` lookup over a state source (panel words included). */
  readonly stateLookup: (read: (deviceId: number) => string | undefined) => NcDeviceStateLookup
  readonly noteState?: (deviceId: number, state: string) => void
  readonly noteSlices?: (deviceId: number, slices: NcReadingSlices) => void
  /** The engine's own reading of a `serviceValue` gate: kept fresh by the service itself. */
  readonly serviceGate?: NcServiceGateLookup
}

/** Does the rule carry a gate the dwell host must read before it fires? */
export function dwellRuleIsGated(rule: NcRule): boolean {
  const { deviceState, deviceReading, serviceValue } = rule.conditions
  return deviceState !== undefined || deviceReading !== undefined || serviceValue !== undefined
}

/**
 * The word match of a `deviceState` gate over the words a device reads as: `null` when it
 * reads as nothing. Pure, shared by the fresh read and the status line so they agree.
 */
export function stateGateVerdict(
  gate: NonNullable<NcRule['conditions']['deviceState']>,
  words: readonly string[] | undefined,
): boolean | null {
  if (words === undefined || words.length === 0) return null
  const wanted = new Set(gate.states.map((word) => word.trim().toLowerCase()))
  return words.some((word) => wanted.has(word.trim().toLowerCase()))
}

async function stateGate(rule: NcRule, deps: DwellGateDeps): Promise<boolean | null> {
  const gate = rule.conditions.deviceState
  if (gate === undefined) return true
  if (deps.readDeviceStates === undefined) return null
  let fresh: ReadonlyMap<number, string>
  try {
    fresh = await deps.readDeviceStates([gate.deviceId])
  } catch (err: unknown) {
    deps.logger.warn('sensor dwell gate: the device state read threw', {
      tags: { deviceId: gate.deviceId },
      meta: { ruleId: rule.id, error: String(err) },
    })
    return null
  }
  const state = fresh.get(gate.deviceId)
  if (state === undefined) return null
  deps.noteState?.(gate.deviceId, state)
  return stateGateVerdict(gate, deps.stateLookup((id) => fresh.get(id))(gate.deviceId))
}

async function readingGate(rule: NcRule, deps: DwellGateDeps): Promise<boolean | null> {
  const gate = rule.conditions.deviceReading
  if (gate === undefined) return true
  if (deps.readSlices === undefined) return null
  let slices: NcReadingSlices | null
  try {
    slices = await deps.readSlices(gate.deviceId)
  } catch (err: unknown) {
    deps.logger.warn('sensor dwell gate: the reading read threw', {
      tags: { deviceId: gate.deviceId },
      meta: { ruleId: rule.id, error: String(err) },
    })
    return null
  }
  if (slices === null) return null
  deps.noteSlices?.(gate.deviceId, slices)
  return readingGateOf(gate, slices, deps.now())
}

/** Not known and `notify` is a pass, as it is to the engine; not known and `skip` stays not known. */
function serviceGate(rule: NcRule, deps: DwellGateDeps): boolean | null {
  const gate = rule.conditions.serviceValue
  if (gate === undefined) return true
  const { verdict, passes } =
    deps.serviceGate?.(gate, rule.ownerUserId) ?? serviceGateOf(gate, undefined)
  return passes ? true : verdict
}

export async function readDwellGate(rule: NcRule, deps: DwellGateDeps): Promise<boolean | null> {
  const answers = [
    await stateGate(rule, deps),
    await readingGate(rule, deps),
    serviceGate(rule, deps),
  ]
  if (answers.includes(false)) return false
  return answers.includes(null) ? null : true
}
