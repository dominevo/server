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
import { saysAll } from '../home-read/home-names.js'
import { isByHand } from './change-guards.js'
import {
  coversLooked,
  coversThere,
  type Look,
  type Looked,
  notThere,
  wayInMeant,
} from './covers-looked.js'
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

interface Meant extends CoversMeant {
  /** The kinds that were said and are not there. */
  readonly absent: readonly string[]
}

/** The devices the words mean, and the ones beside them; a word for a way in alone means none. */
function meantBy(
  looks: readonly Look[],
  facts: FactsOf,
  name: string | undefined,
  of: ChangeOf,
): Meant | NotProposed {
  const [first] = looks
  const devices = first?.devices ?? []
  if (name === undefined || of.wordMeansAll) return { ...NONE_BESIDE, absent: [], meant: devices }
  if (!of.covers) {
    const own = byOwnName(devices, name)
    return { ...NONE_BESIDE, absent: [], meant: own.length > 0 ? own : devices }
  }
  const isOne = looks.length === 1
  // A word for a way in, with no device of that name, means no shutter.
  if (isOne && asksForWayIn(name) && byOwnName(devices, name).length === 0) {
    return notProposed('by_hand', BY_HAND)
  }
  const kinds = looks.map(({ ask, devices: found }) => ({
    ask,
    ...(found.length === 0
      ? { ...NONE_BESIDE, meant: found }
      : coversMeant(found, byOwnName(found, ask), facts, ask, saysAll(name))),
  }))
  const meant = [...new Set(kinds.flatMap((kind) => kind.meant))]
  const beside = (some: readonly KnownDevice[]): readonly KnownDevice[] =>
    [...new Set(some)].filter((device) => !meant.includes(device))
  const covers: Meant = {
    meant,
    unsure: beside(kinds.flatMap((kind) => kind.unsure)),
    otherKind: beside(kinds.flatMap((kind) => kind.otherKind)),
    more: beside(kinds.flatMap((kind) => kind.more)),
    absent: isOne ? [] : kinds.filter((kind) => kind.meant.length === 0).map(({ ask }) => ask),
  }
  if (meant.length > 0) return covers
  const aside = [...covers.unsure, ...covers.otherKind]
  const open = aside.filter(({ id }) => !isByHand(facts.get(id)))
  if ((isOne && asksForWayIn(name)) || open.length === 0) {
    return notProposed('by_hand', BY_HAND, onlyName(aside))
  }
  return notProposed(
    'which_one',
    `Nothing was declared as that kind of cover. Ask whether one of these is meant, and take it by its name: ${names(open)}.`,
  )
}

async function lookedFor(
  ports: ChangePorts,
  all: readonly KnownDevice[],
  { name, room }: DeviceWanted,
  of: ChangeOf,
): Promise<Looked> {
  if (of.covers && name !== undefined) return coversLooked(ports, all, name, room)
  const { devices, hint } = devicesFor(all, { name, room })
  return {
    looks: [{ ask: name ?? '', devices }],
    there: devices,
    place: null,
    hint,
    unclear: null,
    dropped: [],
  }
}

/** Nothing was found: by hand, asked back or not there, and what there is instead. */
async function nothingFor(
  ports: ChangePorts,
  all: readonly KnownDevice[],
  { looks, there, place, hint, unclear }: Looked,
  name: string,
  of: ChangeOf,
): Promise<NotProposed> {
  const byHand = of.covers && looks.length === 1 ? await wayInMeant(ports, all, name) : []
  if (byHand.length > 0) return notProposed('by_hand', BY_HAND, onlyName(byHand))
  if (unclear !== null && unclear.length > 0) {
    return notProposed(
      'which_one',
      `It is not clear which cover is meant. Ask. ${coversThere(unclear, all)}`,
    )
  }
  if (looks.length > 1 || (looks.length === 1 && place !== null)) {
    const asks = looks.map(({ ask }) => ask)
    return notProposed('not_found', `${notThere(asks, place)} ${coversThere(there, all)}`)
  }
  return notProposed('not_found', hint ?? `There is no ${of.what}.`)
}

export async function pickDevices(
  ports: ChangePorts,
  wanted: DeviceWanted,
  of: ChangeOf,
): Promise<PickedDevices | NotProposed> {
  const { name, room } = wanted
  const all = await knownDevices(ports.reads)
  const asked = await lookedFor(ports, all, wanted, of)
  const found = [...new Set([...asked.looks.flatMap(({ devices }) => devices), ...asked.dropped])]
  if (asked.looks.every(({ devices }) => devices.length === 0)) {
    return nothingFor(ports, all, asked, name ?? '', of)
  }
  const facts = await ports.facts(found.map(({ id }) => id))
  const which = meantBy(asked.looks, facts, name, of)
  if ('status' in which) return which
  const { meant, unsure, otherKind, absent } = which
  const more = [...which.more, ...asked.dropped].filter(
    (device) => !unsure.includes(device) && !otherKind.includes(device),
  )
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
  const byHand = [...meant, ...unsure, ...otherKind, ...more].filter(
    ({ id }) =>
      isByHand(facts.get(id)) && (asked.looks.length > 1 || types.has(facts.get(id)?.type)),
  )
  const besides = (devices: readonly KnownDevice[]): readonly KnownDevice[] =>
    devices.filter((device) => !byHand.includes(device))
  return {
    status: 'picked',
    devices: able,
    hint: sentences(
      asked.hint,
      notThere(absent, asked.place),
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
