/**
 * The saved day and night setting can name a sensor child that is about to be retired. The hub's
 * daylight authority owns the setting, so it is read and moved through its capability, and the child
 * is only given up once the setting no longer names it.
 */
import {
  ambientLightSensorCapability,
  type DaylightSettings,
  errMsg,
  weatherStationCapability,
} from '@dominevo/types'

/** `daylight-phase` as this addon uses it. */
export interface DaylightDoor {
  getSettings(): Promise<DaylightSettings>
  setSettings(settings: DaylightSettings): Promise<unknown>
}

/** The station that takes over, and whether its slice carries a light level now. */
export interface StationTarget {
  readonly deviceId: number
  readonly hasLight: boolean
}

/** Whether the child can go: `reason` says why it cannot. */
export type DaylightRelease =
  | { readonly free: true; readonly moved: boolean }
  | { readonly free: false; readonly reason: string }

const LIGHT_FIELD = 'illuminance'

/**
 * Make sure the day and night setting does not name `childId`. One that reads the child's light level
 * moves to the station's, with the same threshold, hysteresis and dwell. Anything that cannot be read
 * or moved keeps the child: a setting that names a removed device would fall back to the sun.
 */
export async function releaseFromDaylight(
  door: DaylightDoor,
  childId: number,
  station: StationTarget | null,
): Promise<DaylightRelease> {
  let settings: DaylightSettings
  try {
    settings = await door.getSettings()
  } catch (err: unknown) {
    return { free: false, reason: `the day and night setting could not be read: ${errMsg(err)}` }
  }
  if (settings.source !== 'sensor' || settings.deviceId !== childId) {
    return { free: true, moved: false }
  }
  if (settings.cap !== ambientLightSensorCapability.name || settings.fieldPath !== LIGHT_FIELD) {
    return {
      free: false,
      reason: `the day and night setting reads ${settings.cap}.${settings.fieldPath}, which the station does not replace`,
    }
  }
  if (station === null || !station.hasLight) {
    return {
      free: false,
      reason: 'the day and night setting reads it and the station has no light',
    }
  }
  try {
    await door.setSettings({
      ...settings,
      deviceId: station.deviceId,
      cap: weatherStationCapability.name,
      fieldPath: LIGHT_FIELD,
    })
  } catch (err: unknown) {
    return { free: false, reason: `the day and night setting could not be moved: ${errMsg(err)}` }
  }
  return { free: true, moved: true }
}
