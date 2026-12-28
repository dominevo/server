/** Which devices a proposed change means, and why it means none. Reads only what this person sees. */
import {
  DeviceType,
  HOME_CHANGE_MAX_TARGETS,
  type HomeNoChangeReason,
  type HomeProposal,
} from '@dominevo/types'
import { saysCoverKind } from '../home-read/cover-words.js'
import { coversSaid, isCalled } from '../home-read/covers-said.js'
import { sentences } from '../home-read/home-answer.js'
import {
  devicesFor,
  type KnownDevice,
  knownDevices,
  knownNames,
} from '../home-read/home-devices.js'
import { saysAll } from '../home-read/home-names.js'
import { isByHand } from './change-guards.js'
import {
  byOwnName,
  type CoversMeant,
  coversMeant,
  declaredOtherwise,
  NONE_BESIDE,
} from './covers-meant.js'
import type { ChangeCall, ChangePorts, DeviceFacts, FactsOf } from './ports.js'
import { asksForWayIn } from './way-in.js'

export type NotProposed = Extract<HomeProposal, { status: 'not_proposed' }>

export const notProposed = (
  reason: HomeNoChangeReason,
  hint: string,
  about: string | null = null,
): NotProposed => ({ status: 'not_proposed', reason, about, hint })

const BY_HAND =
  'Locks, alarms, sirens, doors, gates, garage doors, valves and water heaters are only changed by hand, on the page of that device in the app. Say so, name no other page or section, and do not offer to do it.'

export interface DeviceWanted {
  readonly name?: string | undefined
  readonly room?: string | undefined
}

/** One thing a change is for. */
export interface ChangeOf {
  /** What such a device has to have. */
  readonly cap: string
  readonly is: (facts: DeviceFacts | undefined) => boolean
  /** Asked for by its room only, it has to be this as well: a plug is not turned off with the lamps. */
  readonly ofRoom?: (facts: DeviceFacts | undefined) => boolean
  /**
   * The word for such a thing means all of them ("the lights"). Without it a name decides when
   * something has it: who says "the garage door" does not mean every shutter.
   */
  readonly wordMeansAll?: true
  /** The words name a kind of cover: the one each was declared with decides. */
  readonly covers?: true
  /** "light or switch". */
  readonly what: string
  /** The call that would be made: what this person must be allowed. */
  readonly call: (device: KnownDevice) => ChangeCall
}

export interface PickedDevices {
  readonly status: 'picked'
  readonly devices: readonly KnownDevice[]
  /** What was left out and what else may be meant. */
  readonly hint: string | null
}

const onlyName = (devices: readonly KnownDevice[]): string | null =>
  devices.length === 1 ? (devices[0]?.name ?? null) : null
const names = (devices: readonly KnownDevice[]): string =>
  knownNames(devices.map(({ name }) => name))

function noneOf(
  asked: readonly KnownDevice[],
  facts: FactsOf,
  wanted: DeviceWanted,
  what: string,
): NotProposed {
  const byHand = asked.filter(({ id }) => isByHand(facts.get(id)))
  if (wanted.name === undefined) {
    return notProposed(
      byHand.length > 0 ? 'by_hand' : 'not_found',
      `There is no ${what} to change there.${byHand.length > 0 ? ` ${BY_HAND}` : ''}`,
    )
  }
  return byHand.length > 0
    ? notProposed('by_hand', BY_HAND, onlyName(byHand))
    : notProposed('cannot', `What has that name is no ${what}: ${names(asked)}.`, onlyName(asked))
}

/** The devices the words mean, and the ones beside them; a word for a way in alone means none. */
function meantBy(
  { devices, asks }: Looked,
  facts: FactsOf,
  name: string | undefined,
  of: ChangeOf,
): CoversMeant | NotProposed {
  if (name === undefined || of.wordMeansAll) return { ...NONE_BESIDE, meant: devices }
  const named = new Set(asks.flatMap((ask) => byOwnName(devices, ask)))
  const own = devices.filter((device) => named.has(device))
  if (!of.covers) return { ...NONE_BESIDE, meant: own.length > 0 ? own : devices }
  // A word for a way in, with no device of that name, means no shutter.
  if (own.length === 0 && asksForWayIn(name)) return notProposed('by_hand', BY_HAND)
  const covers = coversMeant(devices, own, facts, name, saysAll(name))
  if (covers.meant.length > 0) return covers
  const aside = [...covers.unsure, ...covers.otherKind]
  const open = aside.filter(({ id }) => !isByHand(facts.get(id)))
  if (asksForWayIn(name) || open.length === 0) {
    return notProposed('by_hand', BY_HAND, onlyName(aside))
  }
  return notProposed(
    'which_one',
    `Nothing was declared as that kind of cover. Ask whether one of these is meant, and take it by its name: ${names(open)}.`,
  )
}

interface Looked {
  readonly devices: readonly KnownDevice[]
  /** The words each of them was looked for with. */
  readonly asks: readonly string[]
  readonly hint: string | null
}

/** Two kinds of cover in one sentence are looked for one by one, unless something is called so. */
function lookedFor(
  all: readonly KnownDevice[],
  { name, room }: DeviceWanted,
  of: ChangeOf,
): Looked {
  if (name === undefined || !of.covers) {
    return { ...devicesFor(all, { name, room }), asks: name === undefined ? [] : [name] }
  }
  const every = saysAll(name)
  const whole = devicesFor(all, { name, room, every })
  const asks = coversSaid(name)?.asks ?? [name]
  if (asks.length === 1 || whole.devices.some((device) => isCalled(device.name, name))) {
    return { ...whole, asks: [name] }
  }
  const found = asks.map((ask) => ({ ask, ...devicesFor(all, { name: ask, room, every }) }))
  const ids = new Set(found.flatMap(({ devices }) => devices.map(({ id }) => id)))
  if (ids.size === 0) return { ...whole, devices: [], asks }
  const missed = found.filter(({ devices }) => devices.length === 0).map(({ ask }) => ask)
  return {
    devices: all.filter(({ id }) => ids.has(id)),
    asks,
    hint: missed.length > 0 ? `Nothing there fits: ${missed.join(', ')}. Say so.` : null,
  }
}

/** A cover that is only moved by hand and that the words mean, also when this person is not told its role. */
async function wayInMeant(
  ports: ChangePorts,
  all: readonly KnownDevice[],
  name: string,
): Promise<readonly KnownDevice[]> {
  if (!asksForWayIn(name)) return []
  const covers = all.filter(({ type }) => type === DeviceType.Cover)
  const facts = await ports.facts(covers.map(({ id }) => id))
  const kinds = coversSaid(name)?.kinds
  return covers.filter(({ id }) => {
    const role = facts.get(id)?.role
    return (
      isByHand(facts.get(id)) && (kinds === undefined || !saysCoverKind(role) || kinds.has(role))
    )
  })
}

export async function pickDevices(
  ports: ChangePorts,
  wanted: DeviceWanted,
  of: ChangeOf,
): Promise<PickedDevices | NotProposed> {
  const { name, room } = wanted
  const all = await knownDevices(ports.reads)
  const asked = lookedFor(all, wanted, of)
  if (asked.devices.length === 0) {
    const byHand = of.covers ? await wayInMeant(ports, all, name ?? '') : []
    if (byHand.length > 0) return notProposed('by_hand', BY_HAND, onlyName(byHand))
    return notProposed('not_found', asked.hint ?? `There is no ${of.what}.`)
  }
  const facts = await ports.facts(asked.devices.map(({ id }) => id))
  const which = meantBy(asked, facts, name, of)
  if ('status' in which) return which
  const { meant, unsure, otherKind, more } = which
  const { ofRoom } = of
  const ours = meant.filter(
    ({ id }) =>
      of.is(facts.get(id)) && (name !== undefined || ofRoom === undefined || ofRoom(facts.get(id))),
  )
  if (ours.length === 0) return noneOf(meant, facts, wanted, of.what)
  if (name === undefined && room === undefined && ours.length > 1) {
    return notProposed('which_one', `Ask which ${of.what} is meant. There are: ${names(ours)}.`)
  }

  const allowed = ours.filter((device) => ports.may(of.call(device)))
  if (allowed.length === 0) {
    return notProposed('not_allowed', 'This person may not change it.', onlyName(ours))
  }
  const online = allowed.filter((device) => device.online)
  if (online.length === 0) {
    return notProposed('offline', `Not reachable now: ${names(allowed)}.`, onlyName(allowed))
  }
  const having = new Set(await ports.reads.devicesWith([of.cap]))
  const able = online.filter(({ id }) => having.has(id))
  if (able.length === 0) {
    return notProposed('cannot', `It cannot be done with ${names(online)}.`, onlyName(online))
  }
  if (able.length > HOME_CHANGE_MAX_TARGETS) {
    return notProposed(
      'too_many',
      `That is ${able.length} at once, more than ${HOME_CHANGE_MAX_TARGETS}. Ask for a room or for names.`,
    )
  }
  const offline = allowed.filter((device) => !device.online)
  const forbidden = ours.filter((device) => !allowed.includes(device))
  // Of the same type only: a lock is not missed by who sets the thermostat.
  const types = new Set(ours.map(({ id }) => facts.get(id)?.type))
  const byHand = [...meant, ...unsure, ...otherKind].filter(
    ({ id }) => isByHand(facts.get(id)) && types.has(facts.get(id)?.type),
  )
  const besides = (devices: readonly KnownDevice[]): readonly KnownDevice[] =>
    devices.filter((device) => !byHand.includes(device))
  return {
    status: 'picked',
    devices: able,
    hint: sentences(
      asked.hint,
      offline.length > 0 && `Left out, not reachable: ${names(offline)}.`,
      forbidden.length > 0 && `Left out, this person may not: ${names(forbidden)}.`,
      ...(of.covers ? declaredOtherwise(able, facts, name ?? '') : []),
      byHand.length > 0 && `Left out, only by hand: ${names(byHand)}.`,
      besides(unsure).length > 0 &&
        `Left out, it is not known what kind of cover it is: ${names(besides(unsure))}. Say so.`,
      besides(otherKind).length > 0 &&
        `Left out, declared as another kind of cover: ${names(besides(otherKind))}.`,
      besides(more).length > 0 && `These may be meant as well: ${names(besides(more))}.`,
    ),
  }
}
