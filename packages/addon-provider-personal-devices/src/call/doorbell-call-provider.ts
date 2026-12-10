import {
  type DoorbellCallCandidate,
  type DoorbellCallEntry,
  type DoorbellCallOptions,
  type IDoorbellCallProvider,
  type IScopedLogger,
} from '@dominevo/types'
import type { CallPhone } from './doorbell-call-service.js'
import type { DoorbellCallSettingsStore } from './doorbell-call-settings.js'

/** A user the list may name. */
export interface CallUser {
  readonly userId: string
  readonly label: string
}

export interface DoorbellCallProviderPorts {
  readonly logger: IScopedLogger
  readonly store: Pick<DoorbellCallSettingsStore, 'read' | 'write'>
  /**
   * The camera an answered call of this doorbell opens: the device itself when it is a camera,
   * else its parent camera; null when there is none.
   */
  cameraOf(doorbellDeviceId: number): Promise<number | null>
  phones(): readonly CallPhone[]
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
  return [
    ...[...labels].map(([userId, label]) => ({
      recipient: `user:${userId}`,
      label,
    })),
    ...phones.map((phone) => ({
      recipient: `device:${phone.deviceId}`,
      label: `${phone.name} (${labels.get(phone.userId) ?? phone.userId})`,
    })),
  ]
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
      if (settings.entries === undefined) return
      const cameraId = await ports.cameraOf(deviceId)
      if (cameraId === null) {
        ports.logger.warn('doorbell call list refused: no camera stands behind this doorbell', {
          tags: { deviceId },
        })
        throw new DoorbellCallUnsupportedError(deviceId)
      }
      await ports.store.write(deviceId, {
        cameraId,
        entries: settings.entries,
      })
      ports.logger.info('doorbell call list saved', {
        tags: { deviceId },
        meta: {
          cameraId,
          entries: settings.entries.map((entry) => `${entry.recipient}=${entry.mode}`),
        },
      })
    },
  }
}
