/**
 * The provider of `home-change` (planning#1665, D1294): four proposals and the person's answer to one.
 *
 * A proposal reads the home as its caller, resolves what is meant into the exact calls and keeps them
 * behind a token. It makes none of them. `answer` makes them, once, as the person who confirms.
 */
import {
  ClimateControlStatusSchema,
  CoverStatusSchema,
  type HomeChange,
  type HomeChangeFailure,
  type HomeChangeResult,
  type HomeChangeTarget,
  type HomeProposal,
  type HomeReading,
  type IHomeChangeProvider,
  type IScopedLogger,
  SwitchStatusSchema,
  switchRefusesSetState,
} from '@dominevo/types'
import { TRPCError } from '@trpc/server'
import { sentences } from '../home-read/home-answer.js'
import type { KnownDevice } from '../home-read/home-devices.js'
import { stateOf } from '../home-read/home-state.js'
import { type DeviceRead, readStatuses } from '../home-read/home-statuses.js'
import { callIsPlain, isPlainCover, isPlainPower, isThermostat } from './change-guards.js'
import type { PendingChanges, ProposedChange } from './pending-changes.js'
import { type NotProposed, notProposed, pickDevices } from './pick-devices.js'
import { runnableNamed, stillAsJudged } from './pick-runnable.js'
import type { ChangeCall, ChangePorts, FactsOf, PlannedCall } from './ports.js'
import { toldApart } from './told-apart.js'

/** Below the time a call of the hub has, so a device that hangs is named and the others are told. */
export const CHANGE_CALL_TIMEOUT_MS = 15_000

/** Who asks. `null` = no person: an addon, a node, a token. */
export interface ChangePerson {
  readonly userId: string
  /** From their own session, not through something that answers for them. */
  readonly inPerson: boolean
}

export interface HomeChangeDeps {
  readonly ports: ChangePorts
  readonly pending: PendingChanges
  readonly person: ChangePerson | null
  readonly logger: IScopedLogger
  readonly now?: () => number
  readonly callTimeoutMs?: number
}

interface Planned {
  readonly target: HomeChangeTarget
  readonly call: PlannedCall
}

const targetOf = (read: DeviceRead, device: KnownDevice): HomeChangeTarget => ({
  deviceId: device.id,
  name: device.name,
  room: device.room,
  kind: device.kind,
  ...stateOf(read),
})

const plan = (target: HomeChangeTarget, call: ChangeCall): Planned => ({
  target,
  call: { ...call, name: target.name, deviceId: target.deviceId },
})

/** On the card and in how it ended: two that have one name have their rooms. */
function planned(made: readonly Planned[]): readonly Planned[] {
  const names = toldApart(made.map(({ target }) => target))
  return made.map(({ target, call }, at) => {
    const name = names[at] ?? target.name
    return { target: { ...target, name }, call: { ...call, name } }
  })
}

/** Fully open and fully closed are commands of their own: every cover has them. */
function coverCall(deviceId: number, position: number): ChangeCall {
  if (position === 0) return { method: 'cover.close', input: { deviceId } }
  if (position === 100) return { method: 'cover.open', input: { deviceId } }
  return { method: 'cover.setPosition', input: { deviceId, position } }
}

/** A card shows one decimal: what is sent has no more. */
const shownDegrees = (degrees: number): number => Math.round(degrees * 10) / 10

const celsius = (value: number): HomeReading => ({ value, unit: '°C' })

/** `null`: it is so already. A text: why it cannot. */
type OnePlan = Planned | null | string

function planPower(on: boolean) {
  return (target: HomeChangeTarget, { statuses }: DeviceRead): OnePlan => {
    const now = SwitchStatusSchema.safeParse(statuses['switch'])
    if (now.success && now.data.on === on) return null
    return plan(target, {
      method: 'switch.setState',
      input: { deviceId: target.deviceId ?? 0, on },
    })
  }
}

function planCover(position: number) {
  return (target: HomeChangeTarget, { statuses }: DeviceRead): OnePlan => {
    const read = CoverStatusSchema.pick({ state: true, position: true }).safeParse(
      statuses['cover'],
    )
    const at = read.success ? read.data.position : null
    if (at === position) return null
    if (position === 0 && target.state === 'closed') return null
    if (position === 100 && target.state === 'open') return null
    if (position > 0 && position < 100 && at === null) {
      return `${target.name} only opens and closes: use 0 or 100.`
    }
    return plan(target, coverCall(target.deviceId ?? 0, position))
  }
}

function planTemperature(degrees: number) {
  return (target: HomeChangeTarget, { statuses }: DeviceRead): OnePlan => {
    const { name } = target
    const read = ClimateControlStatusSchema.pick({
      mode: true,
      target: true,
      minTemp: true,
      maxTemp: true,
      tempStep: true,
    }).safeParse(statuses['climate-control'])
    if (!read.success) return `${name} did not say how it is set.`
    const { mode, target: set, minTemp, maxTemp, tempStep } = read.data
    if (mode === 'off') return `${name} is off: it is turned on by hand first.`
    if (set === null) return `${name} is not set to one temperature now.`
    if (degrees < (minTemp ?? degrees) || degrees > (maxTemp ?? degrees)) {
      return `${name} goes from ${minTemp ?? '?'} to ${maxTemp ?? '?'} °C.`
    }
    const steps = degrees / (tempStep ?? degrees)
    if (Math.abs(steps - Math.round(steps)) > 0.001) {
      return `${name} goes in steps of ${tempStep} °C.`
    }
    if (set === degrees) return null
    return plan(
      { ...target, reading: celsius(set) },
      {
        method: 'climateControl.setTarget',
        input: { deviceId: target.deviceId ?? 0, target: degrees },
      },
    )
  }
}

interface Made {
  readonly result: HomeChangeResult
  /** One for each call, in their order; `null` = done. */
  readonly outcomes: readonly (HomeChangeFailure | null)[]
}

class NoAnswer extends Error {}

/** Resolves with the call, or rejects when its time is over: the call itself is not taken back. */
async function inTime(call: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new NoAnswer()), ms)
  })
  try {
    await Promise.race([call, late])
  } finally {
    clearTimeout(timer)
  }
}

function reasonOf(error: unknown): HomeChangeFailure['reason'] {
  if (error instanceof NoAnswer) return 'no_answer'
  if (!(error instanceof TRPCError)) return 'failed'
  if (error.code === 'FORBIDDEN' || error.code === 'UNAUTHORIZED') return 'refused'
  return error.code === 'TIMEOUT' ? 'no_answer' : 'failed'
}

export function createHomeChangeProvider(deps: HomeChangeDeps): IHomeChangeProvider {
  const { ports, pending, logger } = deps
  const now = deps.now ?? Date.now

  /** Only a person has a card to answer. */
  const person = (): ChangePerson => {
    if (deps.person !== null) return deps.person
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Only a person changes the home this way' })
  }

  const propose = (change: HomeChange, calls: readonly PlannedCall[], hint: string | null) => {
    const { userId } = person()
    const kept = pending.propose(userId, { change, calls })
    return { status: 'proposed' as const, ...kept, change, hint }
  }

  const proposeFor = async (
    devices: readonly KnownDevice[],
    caps: readonly string[],
    what: Pick<HomeChange, 'action' | 'value'>,
    planOne: (target: HomeChangeTarget, read: DeviceRead) => OnePlan,
    hint: string | null,
    refusal: (why: string, about: string | null) => NotProposed,
  ): Promise<HomeProposal> => {
    const reads = await readStatuses(
      ports.reads,
      devices.map((device) => ({ device, caps })),
    )
    const plans = devices.map((device, at) => {
      const read = reads[at] ?? { device, caps, statuses: {} }
      return planOne(targetOf(read, device), read)
    })
    const made = planned(plans.filter((one) => one !== null && typeof one !== 'string'))
    const why = plans.filter((one) => typeof one === 'string')
    const about = devices.length === 1 ? (devices[0]?.name ?? null) : null
    if (made.length > 0) {
      return propose(
        { ...what, targets: made.map(({ target }) => target), unseen: false, does: null },
        made.map(({ call }) => call),
        sentences(hint, ...why),
      )
    }
    return why.length > 0
      ? refusal(why.join(' '), about)
      : notProposed('already', 'It is so already: nothing to change.', about)
  }

  /** What the card stood for has to hold when it is answered: the thing, and what this person may do. */
  const stillStands = async (call: PlannedCall, facts: FactsOf): Promise<boolean> => {
    if (!ports.may(call)) throw new TRPCError({ code: 'FORBIDDEN' })
    const { deviceId, method } = call
    if (deviceId === null) return stillAsJudged(ports, call)
    if (!callIsPlain(method, facts.get(deviceId))) return false
    return (
      method !== 'switch.setState' || !switchRefusesSetState(await ports.switchOptions(deviceId))
    )
  }

  /** Each is tried: one that hangs or refuses takes nothing from the rest. An outcome for each call. */
  const make = async ({ calls }: ProposedChange): Promise<Made> => {
    const facts = ports.facts(calls.flatMap(({ deviceId }) => (deviceId === null ? [] : deviceId)))
    const outcomes = await Promise.all(
      calls.map(async (call): Promise<HomeChangeFailure | null> => {
        const { name } = call
        try {
          if (!(await stillStands(call, await facts))) return { name, reason: 'changed' }
          await inTime(ports.make(call), deps.callTimeoutMs ?? CHANGE_CALL_TIMEOUT_MS)
          return null
        } catch (error) {
          return { name, reason: reasonOf(error) }
        }
      }),
    )
    const left = outcomes.filter((one) => one !== null)
    const end =
      left.length === 0
        ? 'done'
        : left.length < calls.length
          ? 'partly'
          : left.every(({ reason }) => reason === 'refused')
            ? 'refused'
            : 'failed'
    return { outcomes, result: { end, atMs: now(), failed: left } }
  }

  return {
    async power({ on, name, room }) {
      person()
      const picked = await pickDevices(
        ports,
        { name, room },
        {
          cap: 'switch',
          is: isPlainPower,
          ofRoom: (facts) => facts?.type === 'light',
          wordMeansAll: true,
          what: 'light or switch',
          call: ({ id }) => ({ method: 'switch.setState', input: { deviceId: id, on } }),
        },
      )
      if (picked.status !== 'picked') return picked
      const settable = await Promise.all(
        picked.devices.map(async ({ id }) => !switchRefusesSetState(await ports.switchOptions(id))),
      )
      const devices = picked.devices.filter((_, at) => settable[at] === true)
      if (devices.length === 0) {
        return notProposed('cannot', 'It says whether it is on, and cannot be switched.')
      }
      return proposeFor(
        devices,
        ['switch', 'brightness'],
        { action: on ? 'turn_on' : 'turn_off', value: null },
        planPower(on),
        picked.hint,
        (why, about) => notProposed('cannot', why, about),
      )
    },

    async cover({ position, name, room }) {
      person()
      const picked = await pickDevices(
        ports,
        { name, room },
        {
          cap: 'cover',
          covers: true,
          is: isPlainCover,
          what: 'shutter, blind, curtain or awning',
          call: ({ id }) => coverCall(id, position),
        },
      )
      if (picked.status !== 'picked') return picked
      return proposeFor(
        picked.devices,
        ['cover'],
        position === 0
          ? { action: 'close', value: null }
          : position === 100
            ? { action: 'open', value: null }
            : { action: 'set_position', value: { value: position, unit: '%' } },
        planCover(position),
        picked.hint,
        (why, about) => notProposed('cannot', why, about),
      )
    },

    async temperature({ degrees: asked, name, room }) {
      person()
      const degrees = shownDegrees(asked)
      const picked = await pickDevices(
        ports,
        { name, room },
        {
          cap: 'climate-control',
          is: isThermostat,
          what: 'thermostat',
          call: ({ id }) => ({
            method: 'climateControl.setTarget',
            input: { deviceId: id, target: degrees },
          }),
        },
      )
      if (picked.status !== 'picked') return picked
      return proposeFor(
        picked.devices,
        ['climate-control'],
        { action: 'set_temperature', value: celsius(degrees) },
        planTemperature(degrees),
        picked.hint,
        (why, about) => notProposed(why.includes(' goes ') ? 'out_of_range' : 'cannot', why, about),
      )
    },

    async run({ name }) {
      person()
      const found = await runnableNamed(ports, name)
      if (found.status !== 'found') return found
      return propose(
        {
          action: 'run',
          value: null,
          targets: [found.target],
          unseen: found.unseen,
          does: found.does,
        },
        [found.call],
        null,
      )
    },

    async answer({ token, confirm }) {
      const { userId, inPerson } = person()
      if (!inPerson) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'A person answers this in their app' })
      }
      return pending.answer(userId, token, confirm, async (proposed) => {
        const { result, outcomes } = await make(proposed)
        const { action } = proposed.change
        for (const [at, { deviceId }] of proposed.calls.entries()) {
          logger.info('a change proposed by the assistant was confirmed', {
            ...(deviceId === null ? {} : { tags: { deviceId } }),
            meta: {
              userId,
              action,
              outcome: outcomes[at]?.reason ?? 'done',
            },
          })
        }
        return result
      })
    },
  }
}
