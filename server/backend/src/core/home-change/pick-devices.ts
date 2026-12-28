/** Which devices a proposed change means, and why it means none. Reads only what this person sees. */
import {
  HOME_CHANGE_MAX_TARGETS,
  type HomeNoChangeReason,
  type HomeProposal,
} from '@dominevo/types'
import { sentences } from '../home-read/home-answer.js'
import {
  devicesFor,
  type KnownDevice,
  knownDevices,
  knownNames,
} from '../home-read/home-devices.js'
import { findNamed, saysAll } from '../home-read/home-names.js'
import { isByHand } from './change-guards.js'
import { type CoversMeant, coversMeant } from './covers-meant.js'
import type { ChangeCall, ChangePorts, DeviceFacts, FactsOf } from './ports.js'
import { asksForWayIn, asksOnlyForWayIn } from './way-in.js'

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

/** The ones that carry the words in their own name; `null` = none does, the words are of its kind or its room. */
function byOwnName(devices: readonly KnownDevice[], name: string): readonly KnownDevice[] | null {
  const { best } = findNamed(devices, name, (device) => ({
    name: device.name,
    room: null,
    kindWords: [],
  }))
  return best.length > 0 ? best : null
}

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
  return byHand.length > 0 || asksOnlyForWayIn(wanted.name)
    ? notProposed('by_hand', BY_HAND, onlyName(byHand))
    : notProposed('cannot', `What has that name is no ${what}: ${names(asked)}.`, onlyName(asked))
}

const NONE_ASIDE = { unsure: [], otherKind: [], more: [] } as const

/** The devices the words mean, and the ones beside them; a word for a way in alone means none. */
function meantBy(
  asked: readonly KnownDevice[],
  facts: FactsOf,
  name: string | undefined,
  of: ChangeOf,
  every: boolean,
): CoversMeant | NotProposed {
  if (name === undefined || of.wordMeansAll) return { ...NONE_ASIDE, meant: asked }
  const own = byOwnName(asked, name)
  // A word for a way in, with no device of that name, means no shutter.
  if (own === null && asksForWayIn(name)) return notProposed('by_hand', BY_HAND)
  if (!of.covers) return { ...NONE_ASIDE, meant: own ?? asked }
  const covers = coversMeant(asked, own ?? [], facts, name, every)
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

export async function pickDevices(
  ports: ChangePorts,
  wanted: DeviceWanted,
  of: ChangeOf,
): Promise<PickedDevices | NotProposed> {
  const { name, room } = wanted
  const every = of.covers === true && name !== undefined && saysAll(name)
  const asked = devicesFor(await knownDevices(ports.reads), { name, room, every })
  if (asked.devices.length === 0) {
    const isWayIn = of.covers ? asksForWayIn(name ?? '') : asksOnlyForWayIn(name ?? '')
    if (isWayIn) return notProposed('by_hand', BY_HAND)
    return notProposed('not_found', asked.hint ?? `There is no ${of.what}.`)
  }
  const facts = await ports.facts(asked.devices.map(({ id }) => id))
  const which = meantBy(asked.devices, facts, name, of, every)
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
      byHand.length > 0 && `Left out, only by hand: ${names(byHand)}.`,
      besides(unsure).length > 0 &&
        `Left out, it is not known what kind of cover it is: ${names(besides(unsure))}. Say so.`,
      besides(otherKind).length > 0 &&
        `Left out, declared as another kind of cover: ${names(besides(otherKind))}.`,
      besides(more).length > 0 && `These may be meant as well: ${names(besides(more))}.`,
    ),
  }
}
