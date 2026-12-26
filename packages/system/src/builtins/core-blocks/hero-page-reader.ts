/**
 * What the page of ONE device needs beside its slices (planning#1422): the door linked to a lock, the presets
 * saved for a fan, what a siren can be asked for, the names of a dishwasher's programmes. Read only for the full hero of one device, never for rows or
 * tiles. A read that fails, or is late, is logged and left out: the page then keeps the web card, it never says "none".
 *
 * The linked door is another device: its name and its reading go only to a person who may see that device. Anyone else,
 * and anyone whose access could not be read, is answered as if none were linked; the lock's own `door-open` state is
 * what tells them that it cannot be locked now.
 */
import {
  type CapCaller,
  ContactStatusSchema,
  DeviceType,
  type HeroPageAnswers,
  type IScopedLogger,
  type LinkedDoor,
} from '@dominevo/types'

export interface HeroPageReaderDeps {
  readonly logger: IScopedLogger
  /** The contact linked to the lock; `null` = none is linked. */
  readonly linkedDoor: (
    deviceId: number,
  ) => Promise<{ readonly id: number | null; readonly name: string } | null>
  /** Which of `userIds` may see the device (`auth.usersWhoSeeDevice`). */
  readonly usersWhoSee: (deviceId: number, userIds: readonly string[]) => Promise<readonly string[]>
  readonly slice: (deviceId: number, capName: string) => Promise<unknown>
  readonly fanPresets: (deviceId: number) => Promise<NonNullable<HeroPageAnswers['fanPresets']>>
  readonly sirenOptions: (deviceId: number) => Promise<NonNullable<HeroPageAnswers['sirenOptions']>>
  readonly dishwasherPrograms: (
    deviceId: number,
  ) => Promise<NonNullable<HeroPageAnswers['dishwasherPrograms']>>
}

export interface HeroPageSubject {
  readonly deviceId: number
  readonly type: string
  readonly caps: readonly string[]
  /** Who asks; `null` = a call that carries nobody, which may see no other device. */
  readonly caller: CapCaller | null
}

export type HeroPageReader = (subject: HeroPageSubject) => Promise<HeroPageAnswers>

/** A page opens on what is known: a part nobody answers in this time is left out. */
const PART_WAIT_MS = 3000

async function inTime<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), PART_WAIT_MS)
  })
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

export function heroPageReader(deps: HeroPageReaderDeps): HeroPageReader {
  const answered = async <T>(
    deviceId: number,
    part: string,
    read: () => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      return await inTime(read())
    } catch (error) {
      deps.logger.warn('hero page: a part could not be read; the page is served without it', {
        tags: { deviceId },
        meta: { part, error: error instanceof Error ? error.message : String(error) },
      })
      return undefined
    }
  }
  const maySee = async (lockId: number, sensorId: number | null, caller: CapCaller | null) => {
    if (caller === null || caller.shareView === true) return false
    if (caller.isAdmin) return true
    if (sensorId === null) return false
    const seenBy = await answered(lockId, 'door contact access', () =>
      deps.usersWhoSee(sensorId, [caller.userId]),
    )
    return seenBy?.includes(caller.userId) === true
  }
  const door = async (deviceId: number, caller: CapCaller | null): Promise<LinkedDoor | null> => {
    const sensor = await deps.linkedDoor(deviceId)
    if (sensor === null || !(await maySee(deviceId, sensor.id, caller))) return null
    // A contact that cannot be read is linked all the same: its reading is unknown, never closed.
    const { id } = sensor
    const slice =
      id === null
        ? undefined
        : await answered(deviceId, 'door contact', () => deps.slice(id, 'contact'))
    const contact = ContactStatusSchema.safeParse(slice)
    return {
      deviceId: id,
      name: sensor.name,
      open: contact.success ? contact.data.entryOpen : null,
    }
  }
  return async ({ deviceId, type, caps, caller }) => {
    const [lockDoor, fanPresets, sirenOptions, dishwasherPrograms] = await Promise.all([
      type === DeviceType.Lock
        ? answered(deviceId, 'linked door', () => door(deviceId, caller))
        : undefined,
      caps.includes('fan-control')
        ? answered(deviceId, 'saved presets', () => deps.fanPresets(deviceId))
        : undefined,
      caps.includes('siren')
        ? answered(deviceId, 'siren options', () => deps.sirenOptions(deviceId))
        : undefined,
      caps.includes('dishwasher')
        ? answered(deviceId, 'programme names', () => deps.dishwasherPrograms(deviceId))
        : undefined,
    ])
    return {
      ...(lockDoor === undefined ? {} : { lockDoor }),
      ...(fanPresets === undefined ? {} : { fanPresets }),
      ...(sirenOptions === undefined ? {} : { sirenOptions }),
      ...(dishwasherPrograms === undefined ? {} : { dishwasherPrograms }),
    }
  }
}
