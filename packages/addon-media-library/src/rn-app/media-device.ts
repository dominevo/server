/**
 * media-device — the app's own `dominevo-media-device` module (screen brightness, audio output
 * appearing), loaded on demand: an app without it, and the web, simply have neither. An `import()`
 * is not listed among the modules a build needs, so its absence never keeps the Media app closed.
 */
import { Platform } from 'react-native'
import type * as MediaDevice from 'dominevo-media-device'
import type { BrightnessPort } from './media-brightness.js'

export type MediaDeviceModule = typeof MediaDevice

/** The module, or `null` where this app has none. */
export async function loadMediaDevice(): Promise<MediaDeviceModule | null> {
  if (Platform.OS === 'web') return null
  try {
    return await import('dominevo-media-device')
  } catch {
    return null
  }
}

/** The screen of `device` as the brightness control reads it: every call is guarded. */
export function brightnessPort(device: () => MediaDeviceModule | null): BrightnessPort {
  return {
    read: async () => {
      try {
        return (await device()?.getBrightness()) ?? null
      } catch {
        return null
      }
    },
    write: (level) => {
      void device()
        ?.setBrightness(level)
        .catch(() => undefined)
    },
    restore: () => {
      void device()
        ?.restoreBrightness()
        .catch(() => undefined)
    },
  }
}
