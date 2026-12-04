/**
 * media-volume — the device volume for the player's swipe, through
 * react-native-volume-manager. The package is a no-op on the web and throws
 * when its native side is not in the build, so every call is guarded: the
 * swipe then simply does nothing.
 */
import { Platform } from 'react-native'
import { getVolume, setVolume } from 'react-native-volume-manager'

/** The swipe exists where the volume can be set. */
export function volumeSwipeAvailable(): boolean {
  return Platform.OS !== 'web'
}

/** The current level 0..1, or `null` when it cannot be read. */
export async function readVolume(): Promise<number | null> {
  try {
    return (await getVolume()).volume
  } catch {
    return null
  }
}

/** Sets the level 0..1 without the system volume panel. */
export function writeVolume(level: number): void {
  void setVolume(level, { showUI: false }).catch(() => undefined)
}
