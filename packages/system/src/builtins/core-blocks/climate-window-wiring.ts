/**
 * Builds the `climate-window` runtime over core-blocks' per-device settings
 * store (D865). Kept out of `core-blocks.addon.ts` so the seam is specced
 * without booting the addon.
 */
import { type AddonContext, type IScopedLogger } from '@dominevo/types'
import {
  CLIMATE_WINDOW_CONTACTS_KEY,
  CLIMATE_WINDOW_MINUTES_KEY,
  ClimateWindowService,
  type ClimateWindowRow,
  type ClimateWindowStore,
} from './climate-window-service.js'

type DeviceSettings = Pick<
  NonNullable<AddonContext['settings']>,
  | 'readDeviceStore'
  | 'writeDeviceStore'
  | 'clearDeviceStore'
  | 'readDeviceStoreBatch'
  | 'listDeviceStoreIds'
>

function rowOf(raw: Readonly<Record<string, unknown>>): ClimateWindowRow {
  return {
    [CLIMATE_WINDOW_CONTACTS_KEY]: raw[CLIMATE_WINDOW_CONTACTS_KEY],
    [CLIMATE_WINDOW_MINUTES_KEY]: raw[CLIMATE_WINDOW_MINUTES_KEY],
  }
}

function hasWindowData(row: ClimateWindowRow): boolean {
  return (
    row[CLIMATE_WINDOW_CONTACTS_KEY] !== undefined || row[CLIMATE_WINDOW_MINUTES_KEY] !== undefined
  )
}

export function climateWindowStoreOver(settings: DeviceSettings): ClimateWindowStore {
  return {
    read: async (deviceId) => rowOf(await settings.readDeviceStore(deviceId)),
    write: async (deviceId, patch) => {
      await settings.writeDeviceStore(deviceId, { ...patch })
    },
    clear: async (deviceId) => {
      await settings.clearDeviceStore(deviceId)
    },
    listAll: async () => {
      const out = new Map<number, ClimateWindowRow>()
      const ids = await settings.listDeviceStoreIds()
      if (ids.length === 0) return out
      for (const [deviceId, raw] of await settings.readDeviceStoreBatch(ids)) {
        const row = rowOf(raw)
        if (hasWindowData(row)) out.set(deviceId, row)
      }
      return out
    },
  }
}

export function buildClimateWindowService(deps: {
  readonly settings: DeviceSettings
  readonly logger: IScopedLogger
}): ClimateWindowService {
  return new ClimateWindowService({
    store: climateWindowStoreOver(deps.settings),
    logger: deps.logger.child('climate-window'),
  })
}
