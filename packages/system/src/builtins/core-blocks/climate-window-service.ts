/**
 * The `climate-window` cap: the window contacts an operator links to a climate
 * and the minutes after which a running climate next to an open one raises an
 * alert. Per-device config, so it lives in the climate's own settings store
 * (D865, keys `windowContacts` / `windowAlertMinutes`).
 *
 *  - Nothing is written onto the contact or the climate's cap slice.
 *  - A deleted contact leaves every list that named it, and a deleted climate
 *    loses its entry, both driven by the device's tombstone (never by absence
 *    from a list, D865). The hook is idempotent.
 */
import {
  CLIMATE_WINDOW_ALERT_MINUTES_DEFAULT,
  type ClimateWindowContactsResult,
  type ClimateWindowMinutesResult,
  type DeviceDataEntry,
  type IClimateWindowProvider,
  type IScopedLogger,
  WindowAlertMinutesSchema,
  WindowContactsSchema,
} from '@dominevo/types'

/** The keys a climate's settings store holds for this cap. */
export const CLIMATE_WINDOW_CONTACTS_KEY = 'windowContacts'
export const CLIMATE_WINDOW_MINUTES_KEY = 'windowAlertMinutes'

export interface ClimateWindowRow {
  readonly [CLIMATE_WINDOW_CONTACTS_KEY]?: unknown
  readonly [CLIMATE_WINDOW_MINUTES_KEY]?: unknown
}

export interface ClimateWindowStore {
  read(deviceId: number): Promise<ClimateWindowRow>
  /** A partial write: only the keys named change. */
  write(deviceId: number, patch: ClimateWindowRow): Promise<void>
  /** Removes the device's whole store row. */
  clear(deviceId: number): Promise<void>
  /** Every device that holds a row, with it. */
  listAll(): Promise<ReadonlyMap<number, ClimateWindowRow>>
}

export interface ClimateWindowServiceDeps {
  readonly store: ClimateWindowStore
  readonly logger: IScopedLogger
}

export class ClimateWindowService
  implements
    Pick<
      IClimateWindowProvider,
      'getWindowAlertMinutes' | 'setWindowAlertMinutes' | 'getWindowContacts' | 'setWindowContacts'
    >
{
  constructor(private readonly deps: ClimateWindowServiceDeps) {}

  /** A stored list that no longer parses reads as none, loudly (D393 spirit: never a guess). */
  private contactsOf(row: ClimateWindowRow, deviceId: number): readonly number[] {
    const raw = row[CLIMATE_WINDOW_CONTACTS_KEY]
    if (raw === undefined) return []
    const parsed = WindowContactsSchema.safeParse(raw)
    if (parsed.success) return parsed.data
    this.deps.logger.warn('climate window: stored contacts no longer parse, read as none', {
      tags: { deviceId },
    })
    return []
  }

  async resolveLinkedDevices(hostDeviceId: number): Promise<readonly number[]> {
    return this.contactsOf(await this.deps.store.read(hostDeviceId), hostDeviceId)
  }

  async getWindowContacts(input: { deviceId: number }): Promise<ClimateWindowContactsResult> {
    return { contactIds: [...(await this.resolveLinkedDevices(input.deviceId))] }
  }

  async setWindowContacts(input: {
    deviceId: number
    contactIds: readonly number[]
  }): Promise<ClimateWindowContactsResult> {
    const contactIds = [...new Set(input.contactIds)]
    await this.deps.store.write(input.deviceId, { [CLIMATE_WINDOW_CONTACTS_KEY]: contactIds })
    return { contactIds }
  }

  async getWindowAlertMinutes(input: { deviceId: number }): Promise<ClimateWindowMinutesResult> {
    const row = await this.deps.store.read(input.deviceId)
    const parsed = WindowAlertMinutesSchema.safeParse(row[CLIMATE_WINDOW_MINUTES_KEY])
    return { minutes: parsed.success ? parsed.data : CLIMATE_WINDOW_ALERT_MINUTES_DEFAULT }
  }

  async setWindowAlertMinutes(input: {
    deviceId: number
    minutes: number
  }): Promise<ClimateWindowMinutesResult> {
    const minutes = WindowAlertMinutesSchema.parse(input.minutes)
    await this.deps.store.write(input.deviceId, { [CLIMATE_WINDOW_MINUTES_KEY]: minutes })
    return { minutes }
  }

  /**
   * The removal tombstone of `deviceId`: its own entry is cleared, and it leaves
   * every climate's list. Returns what was dropped, per store, for the hook.
   */
  async onDeviceRemoved(deviceId: number): Promise<Record<string, number>> {
    const counts: Record<string, number> = {}
    const all = await this.deps.store.listAll()
    if (all.has(deviceId)) {
      await this.deps.store.clear(deviceId)
      counts['climateWindow'] = 1
    }
    let touched = 0
    for (const [climateId, row] of all) {
      if (climateId === deviceId) continue
      const contacts = this.contactsOf(row, climateId)
      if (!contacts.includes(deviceId)) continue
      await this.deps.store.write(climateId, {
        [CLIMATE_WINDOW_CONTACTS_KEY]: contacts.filter((id) => id !== deviceId),
      })
      touched += 1
    }
    if (touched > 0) counts['climateWindowContacts'] = touched
    return counts
  }

  /**
   * What the admin "Clean data of deleted devices" action reads: a climate's own
   * entry, and a contact id still named in some climate's list (count = lists).
   * Reads only; the cleanup runs through `onDeviceRemoved`.
   */
  async listDeviceData(): Promise<readonly DeviceDataEntry[]> {
    const out: DeviceDataEntry[] = []
    const referenced = new Map<number, number>()
    for (const [climateId, row] of await this.deps.store.listAll()) {
      if (climateId > 0) out.push({ store: 'climateWindow', deviceId: climateId, count: 1 })
      for (const id of this.contactsOf(row, climateId)) {
        referenced.set(id, (referenced.get(id) ?? 0) + 1)
      }
    }
    for (const [deviceId, count] of referenced) {
      if (deviceId > 0) out.push({ store: 'climateWindowContacts', deviceId, count })
    }
    return out
  }
}
