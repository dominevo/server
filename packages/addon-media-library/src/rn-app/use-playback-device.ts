/**
 * use-playback-device — how this device signs the positions it writes: an id it minted for
 * itself and keeps (it names this installation, it is neither a token nor an account), and the
 * name the hub knows the device by. The shell gives a name only for a phone registered on the
 * hub; a browser, a desktop window or an unregistered phone has none, and the page then says
 * "another device".
 */
import { useEffect, useState } from 'react'
import { useKitPushStatus } from '@dominevo/viewer-kit'
import type { MediaProgressDevice } from '@dominevo/types'
import {
  isDeviceId,
  MEDIA_DEVICE_STORAGE_KEY,
  mintDeviceId,
  writeDevice,
} from './media-continuity.js'

let idLoad: Promise<string | null> | null = null

/**
 * This device's id, minted on first use. `null` when the device cannot keep one: an id that does
 * not survive a restart would make this device look like a new one each time.
 */
export function loadDeviceId(): Promise<string | null> {
  idLoad ??= import('@react-native-async-storage/async-storage').then(
    async (m): Promise<string | null> => {
      try {
        const stored = await m.default.getItem(MEDIA_DEVICE_STORAGE_KEY)
        if (isDeviceId(stored)) return stored
        const minted = mintDeviceId(Math.random)
        await m.default.setItem(MEDIA_DEVICE_STORAGE_KEY, minted)
        return minted
      } catch {
        return null
      }
    },
    (): null => null,
  )
  return idLoad
}

/** Forget the id read so far (specs only: each starts as a device that never asked). */
export function resetDeviceIdForTests(): void {
  idLoad = null
}

/** This device's id, or `null` until it is read. */
export function usePlaybackDeviceId(): string | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void loadDeviceId().then((value) => {
      if (live) setId(value)
    })
    return () => {
      live = false
    }
  }, [])
  return id
}

/** What a position write is signed with, or `null` until this device's id is read. */
export function usePlaybackDevice(): MediaProgressDevice | null {
  const id = usePlaybackDeviceId()
  const name = useKitPushStatus().deviceName
  return writeDevice(id, name)
}
