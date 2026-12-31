import {
  type CapCaller,
  DOORBELL_CALL_MAX_ENTRIES,
  type DoorbellCallEntry,
  type DoorbellCallMine,
  type DoorbellCallMineMode,
  type DoorbellCallMyPhone,
  type DoorbellCallSetMineResult,
  forbiddenError,
  type IDoorbellCallProvider,
  type IScopedLogger,
} from '@dominevo/types'
import { notAPerson } from '../../shared/signed-in-person.js'
import { type CallPhone, mergeModes } from './doorbell-call-service.js'
import type { DoorbellCallSettingsStore } from './doorbell-call-settings.js'

/**
 * A signed-in person's own side of a doorbell's call list: how it reaches THEIR phones. The list
 * is the one the administrator edits; nothing about anyone else's entries leaves these methods.
 */

/** The capability that makes a device a doorbell. */
const DOORBELL_CAP = 'doorbell'

export interface MyDoorbellCallPorts {
  readonly logger: IScopedLogger
  readonly store: Pick<DoorbellCallSettingsStore, 'read' | 'write' | 'exclusive' | 'readLoaded'>
  /**
   * The camera an answered call of this doorbell opens: the device itself when it is a camera,
   * else its parent camera; null when there is none.
   */
  cameraOf(doorbellDeviceId: number): Promise<number | null>
  phones(): readonly CallPhone[]
  /** Whether a call push to this phone could leave right now (a call token, a transport). */
  canRing(phoneDeviceId: number): Promise<boolean>
  /** Whether this phone gets calls and no notification (D1337). */
  callsOnly?(phoneDeviceId: number): Promise<boolean>
  /** Who owns a device now. */
  ownerOf(deviceId: number): Promise<string | null>
  /** The capability names bound on a device. */
  boundCaps(deviceId: number): Promise<readonly string[]>
  /** Which of `userIds` may open the device (`auth.usersWhoSeeDevice`). */
  usersWhoSeeDevice(deviceId: number, userIds: readonly string[]): Promise<readonly string[]>
  /** Whether a persisted phone registered by `userId` is not live yet: restore still going. */
  phonesNotBack(userId: string): Promise<boolean>
}

/** `null` = the read failed: not known, which is never "no" (D393). */
export type Ringable = boolean | null

export async function ringableOf(
  ports: Pick<MyDoorbellCallPorts, 'canRing' | 'logger'>,
  phone: CallPhone,
): Promise<Ringable> {
  try {
    return await ports.canRing(phone.deviceId)
  } catch (err: unknown) {
    ports.logger.warn('doorbell call form: whether this phone can be called could not be read', {
      tags: { deviceId: phone.deviceId },
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
    return null
  }
}

/** Not known reads as no: the form never claims a restriction it did not read. */
export async function callsOnlyOf(
  ports: Pick<MyDoorbellCallPorts, 'callsOnly' | 'logger'>,
  phone: CallPhone,
): Promise<boolean> {
  try {
    return (await ports.callsOnly?.(phone.deviceId)) === true
  } catch (err: unknown) {
    ports.logger.warn('doorbell call form: whether this phone gets calls only could not be read', {
      tags: { deviceId: phone.deviceId },
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
    return false
  }
}

const personEntry = (userId: string): string => `user:${userId}`
const phoneEntry = (phoneId: number): string => `device:${phoneId}`

/** What a phone gets from a list, merged as the press merges it, and which entry says so. */
export function modeOfPhone(
  entries: readonly DoorbellCallEntry[],
  phoneId: number,
  userId: string,
): Pick<DoorbellCallMyPhone, 'mode' | 'setByUser'> {
  const own = entries.filter((entry) => entry.recipient === phoneEntry(phoneId))
  const person = entries.filter((entry) => entry.recipient === personEntry(userId))
  const mode = [...own, ...person].reduce<DoorbellCallEntry['mode'] | undefined>(
    (merged, entry) => mergeModes(merged, entry.mode),
    undefined,
  )
  return {
    mode: mode ?? 'off',
    setByUser: own.length === 0 && person.length > 0 ? 'person' : 'own',
  }
}

export interface PhoneModeChange {
  readonly userId: string
  /** Every phone an entry naming the person reaches. */
  readonly personPhoneIds: readonly number[]
  readonly phoneId: number
  readonly mode: DoorbellCallMineMode
}

/**
 * The list with one phone of a person set to `mode`. An entry naming the person is replaced, where
 * it stood, by one entry per phone it reaches, each with the mode that phone had. Every entry that
 * is not about these phones stays as it is, in its order.
 */
export function withPhoneMode(
  entries: readonly DoorbellCallEntry[],
  change: PhoneModeChange,
): DoorbellCallEntry[] {
  const { userId, personPhoneIds, phoneId, mode } = change
  const person = personEntry(userId)
  const split = entries.some((entry) => entry.recipient === person)
  const touched = split ? [...new Set([...personPhoneIds, phoneId])] : [phoneId]
  const wanted = new Map(
    touched.map((id) => [
      phoneEntry(id),
      id === phoneId ? mode : modeOfPhone(entries, id, userId).mode,
    ]),
  )
  const listed = new Set(entries.map((entry) => entry.recipient))
  const placed = new Set<string>()
  const next: DoorbellCallEntry[] = []
  const place = (recipient: string, entry?: DoorbellCallEntry): void => {
    const to = wanted.get(recipient)
    if (to === undefined || to === 'off' || placed.has(recipient)) return
    placed.add(recipient)
    next.push(entry?.mode === to ? entry : { recipient, mode: to })
  }
  for (const entry of entries) {
    if (entry.recipient === person) {
      // Only the phones with no entry of their own: the others are updated where they stand.
      for (const recipient of wanted.keys()) if (!listed.has(recipient)) place(recipient)
    } else if (wanted.has(entry.recipient)) {
      place(entry.recipient, entry)
    } else {
      next.push(entry)
    }
  }
  place(phoneEntry(phoneId))
  return next
}

interface Who {
  readonly userId: string
  readonly isAdmin: boolean
}

function signedInPerson(logger: IScopedLogger, method: string, caller: CapCaller | undefined): Who {
  const not = notAPerson(caller)
  if (caller === undefined || not !== null) {
    logger.warn(`doorbell call ${method} refused: not a signed-in person`, {
      meta: { by: caller?.userId ?? null, reason: not },
    })
    throw forbiddenError('only a signed-in person chooses how their phones are reached')
  }
  return { userId: caller.userId, isAdmin: caller.isAdmin }
}

/** What a device id is to a person: a doorbell they see, one they may not, or no doorbell. */
type Doorbell =
  | { readonly kind: 'doorbell'; readonly cameraId: number }
  | { readonly kind: 'unseen' }
  | { readonly kind: 'none' }

async function doorbellOf(
  ports: MyDoorbellCallPorts,
  deviceId: number,
  who: Who,
): Promise<Doorbell> {
  const seen =
    who.isAdmin || (await ports.usersWhoSeeDevice(deviceId, [who.userId])).includes(who.userId)
  if (!seen) return { kind: 'unseen' }
  const cameraId = await ports.cameraOf(deviceId)
  if (cameraId === null) return { kind: 'none' }
  return (await ports.boundCaps(deviceId)).includes(DOORBELL_CAP)
    ? { kind: 'doorbell', cameraId }
    : { kind: 'none' }
}

/** The person's personal devices: registered by them and still theirs. */
async function ownPhones(ports: MyDoorbellCallPorts, userId: string): Promise<CallPhone[]> {
  const registered = ports.phones().filter((phone) => phone.userId === userId)
  const owners = await Promise.all(registered.map((phone) => ports.ownerOf(phone.deviceId)))
  return registered.filter((_, index) => owners[index] === userId)
}

async function viewOf(
  ports: MyDoorbellCallPorts,
  phones: readonly CallPhone[],
  entries: readonly DoorbellCallEntry[],
  userId: string,
): Promise<DoorbellCallMine> {
  const views = await Promise.all(
    phones.map(async (phone): Promise<DoorbellCallMyPhone> => {
      const ringable = await ringableOf(ports, phone)
      return {
        deviceId: phone.deviceId,
        label: phone.name,
        ...(ringable === null ? {} : { canBeCalled: ringable }),
        ...((await callsOnlyOf(ports, phone)) ? { callsOnly: true } : {}),
        ...modeOfPhone(entries, phone.deviceId, userId),
      }
    }),
  )
  return { supported: true, phones: views }
}

/** Whether `mode` would ask a phone for something it is KNOWN not to take. */
async function reachesNothing(
  ports: MyDoorbellCallPorts,
  phone: CallPhone,
  mode: DoorbellCallMineMode,
): Promise<boolean> {
  if (mode === 'off') return false
  if (mode === 'notification') return callsOnlyOf(ports, phone)
  return (await ringableOf(ports, phone)) === false
}

/** One change of one phone, run inside the doorbell's write queue. */
async function changeMine(
  ports: MyDoorbellCallPorts,
  doorbell: { readonly deviceId: number; readonly cameraId: number },
  userId: string,
  phoneId: number,
  mode: DoorbellCallMineMode,
): Promise<DoorbellCallSetMineResult> {
  const { deviceId, cameraId } = doorbell
  const refused = (
    reason: 'not-yours' | 'cannot-be-called' | 'list-full',
  ): DoorbellCallSetMineResult => {
    ports.logger.warn(`doorbell call choice refused: ${reason}`, {
      tags: { deviceId },
      meta: { by: userId, mode },
    })
    return { status: 'refused', reason }
  }
  const phones = await ownPhones(ports, userId)
  const phone = phones.find((own) => own.deviceId === phoneId)
  if (phone === undefined) return refused('not-yours')
  const entries = await ports.store.readLoaded(deviceId)
  // The mode the phone already has changes nothing, so it splits nothing.
  if (modeOfPhone(entries, phoneId, userId).mode === mode) {
    return viewOf(ports, phones, entries, userId)
  }
  if (await reachesNothing(ports, phone, mode)) return refused('cannot-be-called')
  // A split rewrites the person's entry over their live phones: one not restored yet would be lost.
  const splits = entries.some((entry) => entry.recipient === personEntry(userId))
  if (splits && (await ports.phonesNotBack(userId))) {
    ports.logger.warn('doorbell call choice refused: the phones are not all restored', {
      tags: { deviceId },
      meta: { by: userId, mode },
    })
    throw new Error('the personal devices are not all restored yet')
  }
  const next = withPhoneMode(entries, {
    userId,
    personPhoneIds: ports
      .phones()
      .filter((other) => other.userId === userId)
      .map((other) => other.deviceId),
    phoneId,
    mode,
  })
  if (next.length > DOORBELL_CALL_MAX_ENTRIES && next.length > entries.length) {
    return refused('list-full')
  }
  await ports.store.write(deviceId, { cameraId, entries: next })
  ports.logger.info('doorbell call choice saved', {
    tags: { deviceId },
    meta: { by: userId, phoneId, mode },
  })
  return viewOf(ports, phones, next, userId)
}

function noDoorbell(
  ports: MyDoorbellCallPorts,
  deviceId: number,
  userId: string,
): DoorbellCallSetMineResult {
  ports.logger.warn('doorbell call choice refused: no-doorbell', {
    tags: { deviceId },
    meta: { by: userId },
  })
  return { status: 'refused', reason: 'no-doorbell' }
}

/**
 * A person may always turn their own phone off, on a doorbell they no longer see too. It answers
 * as an unseen doorbell reads, and only an entry they have is touched.
 */
async function turnOffUnseen(
  ports: MyDoorbellCallPorts,
  deviceId: number,
  userId: string,
  phoneId: number,
): Promise<DoorbellCallSetMineResult> {
  const entries = await ports.store.readLoaded(deviceId)
  const read = ports.store.read(deviceId)
  const theirs = (await ownPhones(ports, userId)).some((own) => own.deviceId === phoneId)
  if (read.kind !== 'set' || !theirs || modeOfPhone(entries, phoneId, userId).mode === 'off') {
    return noDoorbell(ports, deviceId, userId)
  }
  const doorbell = { deviceId, cameraId: read.setting.cameraId }
  const result = await changeMine(ports, doorbell, userId, phoneId, 'off')
  return 'status' in result ? result : { supported: false, phones: [] }
}

export function buildMyDoorbellCalls(
  ports: MyDoorbellCallPorts,
): Pick<IDoorbellCallProvider, 'getMine' | 'setMine'> {
  return {
    getMine: async ({ deviceId, caller }) => {
      const who = signedInPerson(ports.logger, 'getMine', caller)
      if ((await doorbellOf(ports, deviceId, who)).kind !== 'doorbell') {
        return { supported: false, phones: [] }
      }
      const phones = await ownPhones(ports, who.userId)
      return viewOf(ports, phones, await ports.store.readLoaded(deviceId), who.userId)
    },
    setMine: async ({ deviceId, phoneId, mode, caller }) => {
      const who = signedInPerson(ports.logger, 'setMine', caller)
      const doorbell = await doorbellOf(ports, deviceId, who)
      if (doorbell.kind === 'unseen' && mode === 'off') {
        return ports.store.exclusive(deviceId, () =>
          turnOffUnseen(ports, deviceId, who.userId, phoneId),
        )
      }
      if (doorbell.kind !== 'doorbell') return noDoorbell(ports, deviceId, who.userId)
      const { cameraId } = doorbell
      return ports.store.exclusive(deviceId, () =>
        changeMine(ports, { deviceId, cameraId }, who.userId, phoneId, mode),
      )
    },
  }
}
