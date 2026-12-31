import {
  type DoorbellCallCandidate,
  type DoorbellCallEntry,
  type DoorbellCallOptions,
  type IDoorbellCallProvider,
} from '@dominevo/types'
import {
  buildMyDoorbellCalls,
  callsOnlyOf,
  type MyDoorbellCallPorts,
  type Ringable,
  ringableOf,
} from './doorbell-call-mine.js'
import type { DoorbellCallSettingsStore } from './doorbell-call-settings.js'

/** A user the list may name. */
export interface CallUser {
  readonly userId: string
  readonly label: string
}

export interface DoorbellCallProviderPorts extends MyDoorbellCallPorts {
  /** Every user of the hub; the form names them even before they have a phone. */
  users(): Promise<readonly CallUser[]>
}

export class DoorbellCallUnsupportedError extends Error {
  constructor(readonly deviceId: number) {
    super(`doorbell-call: device ${deviceId} has no camera an answered call could open`)
    this.name = 'DoorbellCallUnsupportedError'
  }
}

function storedEntries(
  store: Pick<DoorbellCallSettingsStore, 'read'>,
  deviceId: number,
): readonly DoorbellCallEntry[] {
  const read = store.read(deviceId)
  return read.kind === 'set' ? read.setting.entries : []
}

/** Users first, then each phone under its owner's name. */
async function candidatesOf(ports: DoorbellCallProviderPorts): Promise<DoorbellCallCandidate[]> {
  const phones = ports.phones()
  let users: readonly CallUser[] = []
  try {
    users = await ports.users()
  } catch (err: unknown) {
    // The list is still editable from the phones alone.
    ports.logger.warn('doorbell call form: the users could not be listed', {
      meta: { error: err instanceof Error ? err.message : String(err) },
    })
  }
  const labels = new Map(users.map((user) => [user.userId, user.label]))
  for (const phone of phones) {
    if (!labels.has(phone.userId)) labels.set(phone.userId, phone.userId)
  }
  const ringable = new Map<number, Ringable>(
    await Promise.all(
      phones.map(async (phone) => [phone.deviceId, await ringableOf(ports, phone)] as const),
    ),
  )
  const callsOnly = new Set<number>()
  for (const phone of phones) {
    if (await callsOnlyOf(ports, phone)) callsOnly.add(phone.deviceId)
  }
  /** A user gets calls only when they have phones and every one of them does. */
  const userCallsOnly = (userId: string): boolean => {
    const own = phones.filter((phone) => phone.userId === userId)
    return own.length > 0 && own.every((phone) => callsOnly.has(phone.deviceId))
  }
  return [
    ...[...labels].map(([userId, label]) => ({
      recipient: `user:${userId}`,
      label,
      ...canBeCalled(
        userRingable(
          phones
            .filter((phone) => phone.userId === userId)
            .map((phone) => ringable.get(phone.deviceId) ?? null),
        ),
      ),
      ...(userCallsOnly(userId) ? { callsOnly: true } : {}),
    })),
    ...phones.map((phone) => ({
      recipient: `device:${phone.deviceId}`,
      label: `${phone.name} (${labels.get(phone.userId) ?? phone.userId})`,
      ...canBeCalled(ringable.get(phone.deviceId) ?? null),
      ...(callsOnly.has(phone.deviceId) ? { callsOnly: true } : {}),
    })),
  ]
}

/** A user can be called when one of their phones can; with no phone at all, nothing rings. */
function userRingable(phones: readonly Ringable[]): Ringable {
  if (phones.some((ringable) => ringable === true)) return true
  return phones.some((ringable) => ringable === null) ? null : false
}

function canBeCalled(ringable: Ringable): Pick<DoorbellCallCandidate, 'canBeCalled'> {
  return ringable === null ? {} : { canBeCalled: ringable }
}

/** The `doorbell-call` provider: the form data of one doorbell's list, and its save (D14). */
export function buildDoorbellCallProvider(ports: DoorbellCallProviderPorts): IDoorbellCallProvider {
  return {
    getOptions: async ({ deviceId }): Promise<DoorbellCallOptions> => {
      const cameraId = await ports.cameraOf(deviceId)
      if (cameraId === null) return { supported: false, candidates: [], entries: [] }
      return {
        supported: true,
        candidates: await candidatesOf(ports),
        entries: [...storedEntries(ports.store, deviceId)],
      }
    },
    setSettings: async ({ deviceId, settings }): Promise<void> => {
      const entries = settings.entries
      if (entries === undefined) return
      await ports.store.exclusive(deviceId, () => saveList(ports, deviceId, entries))
    },
    ...buildMyDoorbellCalls(ports),
  }
}

async function saveList(
  ports: DoorbellCallProviderPorts,
  deviceId: number,
  entries: readonly DoorbellCallEntry[],
): Promise<void> {
  const cameraId = await ports.cameraOf(deviceId)
  if (cameraId === null) {
    ports.logger.warn('doorbell call list refused: no camera stands behind this doorbell', {
      tags: { deviceId },
    })
    throw new DoorbellCallUnsupportedError(deviceId)
  }
  await ports.store.write(deviceId, {
    cameraId,
    entries: [...entries],
  })
  ports.logger.info('doorbell call list saved', {
    tags: { deviceId },
    meta: {
      cameraId,
      entries: entries.map((entry) => `${entry.recipient}=${entry.mode}`),
    },
  })
}
