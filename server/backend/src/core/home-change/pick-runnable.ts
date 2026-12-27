/** The scene, script, Action or automation a name means: one, that this person may run. */
import {
  DeviceType,
  type HomeChange,
  type HomeChangeTarget,
  normalizeSearchText,
} from '@dominevo/types'
import { knownDevices, type KnownDevice, noSuch } from '../home-read/home-devices.js'
import { findNamed, type Named } from '../home-read/home-names.js'
import { type NamesSeen, wordsOfSteps } from './action-words.js'
import { devicesInSteps, stepsAreHarmless } from './change-guards.js'
import { type NotProposed, notProposed } from './pick-devices.js'
import type { ChangePorts, PlannedCall, RunnableAction } from './ports.js'

type Runnable =
  | { readonly kind: 'device'; readonly device: KnownDevice }
  | { readonly kind: 'action'; readonly runnable: RunnableAction }

export interface FoundRunnable {
  readonly status: 'found'
  readonly target: HomeChangeTarget
  readonly call: PlannedCall
  readonly unseen: boolean
  readonly does: HomeChange['does']
}

const RUN_WORDS = 'scene scena szene action azione aktion script skript automation automazione'
const WHAT = 'scene, script, action or automation'

const nameOf = (one: Runnable): string =>
  one.kind === 'device' ? one.device.name : one.runnable.action.name
const namedOf = (one: Runnable): Named => ({
  name: nameOf(one),
  room: null,
  kindWords: RUN_WORDS.split(' '),
})

const isRunnable = ({ type }: KnownDevice): boolean =>
  type === DeviceType.Script || type === DeviceType.Automation

const stepsText = ({ action }: RunnableAction): string => JSON.stringify(action.steps ?? null)

const targetOf = (name: string, deviceId: number | null): HomeChangeTarget => ({
  deviceId,
  name,
  room: null,
  kind: null,
  state: null,
  reading: null,
})

function deviceRun(ports: ChangePorts, device: KnownDevice): FoundRunnable | NotProposed {
  const { id: deviceId, name } = device
  const call: PlannedCall = {
    method: device.type === DeviceType.Script ? 'scriptRunner.run' : 'automationControl.trigger',
    input: { deviceId },
    name,
    deviceId,
  }
  if (!ports.may(call)) return notProposed('not_allowed', 'This person may not run it.', name)
  if (!device.online) return notProposed('offline', `Not reachable now: ${name}.`, name)
  // What it does is written in another system: the card says that it cannot be read here.
  return { status: 'found', target: targetOf(name, deviceId), call, unseen: true, does: null }
}

async function harmless(ports: ChangePorts, { action }: RunnableAction): Promise<boolean> {
  const { steps } = action
  if (steps === undefined) return true
  return stepsAreHarmless(steps, await ports.facts(devicesInSteps(steps)))
}

async function namesSeen(ports: ChangePorts, devices: readonly KnownDevice[]): Promise<NamesSeen> {
  const areas = await ports.reads.areas()
  return {
    devices: new Map(devices.map((device) => [device.id, device])),
    areas: new Map(areas.map(({ id, name }) => [id, name])),
  }
}

async function actionRun(
  ports: ChangePorts,
  runnable: RunnableAction,
  devices: readonly KnownDevice[],
): Promise<FoundRunnable | NotProposed> {
  const { action, cameraId } = runnable
  const { id: actionId, name } = action
  if ((action.variables ?? []).some((one) => one.required === true && one.default === undefined)) {
    return notProposed('cannot', `${name} asks for values: it is run by hand in the app.`, name)
  }
  if (!(await harmless(ports, runnable))) {
    return notProposed(
      'by_hand',
      `${name} does something a card cannot stand for, like moving a gate or a lock: it is run by hand in the app.`,
      name,
    )
  }
  return {
    status: 'found',
    target: targetOf(name, null),
    call: {
      method: 'actions.run',
      input: { actionId, ...(cameraId === null ? {} : { deviceId: cameraId }) },
      name,
      deviceId: null,
      steps: stepsText(runnable),
    },
    unseen: action.steps === undefined,
    does:
      action.steps === undefined
        ? null
        : wordsOfSteps(action.steps, await namesSeen(ports, devices), ports.lang),
  }
}

/** An Action edited while its card waited is not what the person was shown. */
export async function stillAsJudged(ports: ChangePorts, call: PlannedCall): Promise<boolean> {
  if (call.steps === undefined) return true
  const { actionId } = call.input
  const now = (await ports.actions()).find(({ action }) => action.id === actionId)
  return now !== undefined && stepsText(now) === call.steps && (await harmless(ports, now))
}

export async function runnableNamed(
  ports: ChangePorts,
  asked: string,
): Promise<FoundRunnable | NotProposed> {
  const [devices, actions] = await Promise.all([knownDevices(ports.reads), ports.actions()])
  const all: readonly Runnable[] = [
    ...devices.filter(isRunnable).map((device): Runnable => ({ kind: 'device', device })),
    ...actions.map((runnable): Runnable => ({ kind: 'action', runnable })),
  ]
  const { best } = findNamed(all, asked, namedOf)
  if (best.length === 0) return notProposed('not_found', noSuch(WHAT, all.map(namedOf), asked))
  const exact = best.filter(
    (one) => normalizeSearchText(nameOf(one)) === normalizeSearchText(asked),
  )
  const [one, ...others] = exact.length > 0 ? exact : best
  if (one === undefined || others.length > 0) {
    const names = [...new Set(best.map(nameOf))].slice(0, 12).join(', ')
    return notProposed('which_one', `Ask which one is meant. There are: ${names}.`)
  }
  return one.kind === 'device'
    ? deviceRun(ports, one.device)
    : actionRun(ports, one.runnable, devices)
}
