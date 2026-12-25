import type { PersonalReadingKind } from './config.js'
import type { PersonalDeviceHandle } from './personal-device-ports.js'

/** Where a personal device pushes one optional reading: its accessory child. */
export interface PersonalReadingSink {
  write(value: string | number, now: number): void
}

/**
 * The live personal devices and their reading children of this process. Devices are built by the
 * kernel from a context alone, so they announce themselves here when they activate and leave in
 * `removeDevice`; the service and the parent device reach them through it.
 */
export class PersonalDeviceRegistry {
  private readonly devices = new Map<number, PersonalDeviceHandle>()
  private readonly readings = new Map<string, PersonalReadingSink>()
  private trailListener: ((deviceId: number) => void) | null = null

  addDevice(handle: PersonalDeviceHandle): void {
    this.devices.set(handle.deviceId, handle)
  }

  removeDevice(deviceId: number): boolean {
    return this.devices.delete(deviceId)
  }

  device(deviceId: number): PersonalDeviceHandle | null {
    return this.devices.get(deviceId) ?? null
  }

  all(): readonly PersonalDeviceHandle[] {
    return [...this.devices.values()]
  }

  /** Who hears of a trail the history took on a device's own retry, with no report to say so. */
  onTrailRecorded(listener: ((deviceId: number) => void) | null): void {
    this.trailListener = listener
  }

  trailRecorded(deviceId: number): void {
    this.trailListener?.(deviceId)
  }

  addReading(parentId: number, kind: PersonalReadingKind, sink: PersonalReadingSink): void {
    this.readings.set(readingKey(parentId, kind), sink)
  }

  removeReading(parentId: number, kind: PersonalReadingKind, sink: PersonalReadingSink): void {
    const key = readingKey(parentId, kind)
    // A child that was rebuilt may have registered already: only the registered one leaves.
    if (this.readings.get(key) === sink) this.readings.delete(key)
  }

  reading(parentId: number, kind: PersonalReadingKind): PersonalReadingSink | null {
    return this.readings.get(readingKey(parentId, kind)) ?? null
  }
}

function readingKey(parentId: number, kind: PersonalReadingKind): string {
  return `${parentId}:${kind}`
}

/** The registry of this addon's process. */
export const personalDeviceRegistry: PersonalDeviceRegistry = new PersonalDeviceRegistry()
