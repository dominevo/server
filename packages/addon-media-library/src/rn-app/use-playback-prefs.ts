/**
 * use-playback-prefs — the playback preferences of the signed-in person, read from and written
 * to the hub. A hub without the methods answers nothing: the values of this device are used and
 * written, as before, and the settings screen says so. While the hub has not answered, the
 * device's values are what the player reads, so playback never waits.
 *
 * The first read on a device also hands the person's old device values to the hub, once, and only
 * where the hub holds nothing (`onlyUnset`): a choice already on the hub is never replaced.
 */
import { useCallback, useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCapClient, useKitStorage } from '@dominevo/viewer-kit'
import type { MediaPlaybackPrefs, MediaPlaybackPrefsPatch } from '@dominevo/types'
import {
  devicePlaybackPrefs,
  handoverValues,
  hubPlaybackPrefs,
  parsePlaybackPrefs,
  type PlaybackPrefsValues,
} from './media-playback-prefs.js'
import { useMediaPrefsStore } from './media-prefs-store.js'
import { MEDIA_CAP, MEDIA_KEY } from './use-media.js'
import { useMyUserId } from './use-media-cast.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

export const PLAYBACK_PREFS_KEY = [...MEDIA_KEY, 'playbackPrefs'] as const
export const HANDOVER_NAMESPACE = 'media'
export const HANDOVER_FLAG = 'playback-prefs-handed-over'

/**
 * Where the values come from: the hub; this device because the hub has no such methods
 * (`device`); or this device for now, because the hub has not answered (`pending`) or the read
 * failed (`failed`).
 */
export type PlaybackPrefsSource = 'hub' | 'device' | 'pending' | 'failed'

export interface PlaybackPrefsHandle {
  readonly values: PlaybackPrefsValues
  readonly source: PlaybackPrefsSource
  /** Whether a change can be made now: on the hub, or on this device for a hub without the methods. */
  readonly writable: boolean
  readonly set: (patch: MediaPlaybackPrefsPatch) => void
}

/** `null`: the hub has no such methods. */
type HubPrefs = MediaPlaybackPrefs | null

export function usePlaybackPrefs(): PlaybackPrefsHandle {
  const client = useCapClient()
  const queryClient = useQueryClient()
  const storage = useKitStorage(HANDOVER_NAMESPACE)
  const userId = useMyUserId()
  const notice = useMediaNotice()
  const t = useMediaT()
  const device = useMediaPrefsStore()
  const hydrate = device.hydrate
  useEffect(() => {
    void hydrate()
  }, [hydrate])
  const deviceValues = useMemo(() => devicePlaybackPrefs(device, userId), [device, userId])

  const hub = useQuery({
    queryKey: [...PLAYBACK_PREFS_KEY, userId],
    // the hand-over needs to know whose values these are, what the device holds and whether it already ran
    enabled: userId !== null && device.hydrated && storage.ready,
    staleTime: 60_000,
    queryFn: async (): Promise<HubPrefs> => {
      const read = parsePlaybackPrefs(await client.query(MEDIA_CAP, 'getPlaybackPrefs', {}))
      if (read === null) return null
      if ((await storage.getItem(HANDOVER_FLAG)) !== null) return read
      const values = handoverValues(deviceValues)
      // A refused hand-over fails the read: the device's values stay in use and it is tried again.
      const after =
        Object.keys(values).length === 0
          ? read
          : parsePlaybackPrefs(
              await client.mutate(MEDIA_CAP, 'setPlaybackPrefs', { values, onlyUnset: true }),
            )
      if (after === null) throw new Error('playback preferences hand-over not answered')
      await storage.setItem(HANDOVER_FLAG, String(Date.now()))
      return after
    },
  })

  const source: PlaybackPrefsSource = hub.isSuccess
    ? hub.data === null
      ? 'device'
      : 'hub'
    : hub.isError
      ? 'failed'
      : 'pending'
  const hubData = hub.data ?? null
  const values = useMemo(
    () => (hubData === null ? deviceValues : hubPlaybackPrefs(hubData)),
    [hubData, deviceValues],
  )

  const key = hub.isSuccess ? [...PLAYBACK_PREFS_KEY, userId] : null
  const set = useCallback(
    (patch: MediaPlaybackPrefsPatch): void => {
      if (source === 'device') {
        writeDevice(patch, userId)
        return
      }
      if (source !== 'hub' || key === null || hubData === null) return
      // shown at once, put back when the hub refuses
      queryClient.setQueryData<HubPrefs>(key, { ...hubData, ...patch })
      client.mutate(MEDIA_CAP, 'setPlaybackPrefs', { values: patch }).then(
        (raw) => {
          const answered = parsePlaybackPrefs(raw)
          if (answered !== null) queryClient.setQueryData<HubPrefs>(key, answered)
        },
        () => {
          queryClient.setQueryData<HubPrefs>(key, hubData)
          notice({ title: t('media.settings.saveFailed') })
        },
      )
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is rebuilt each render from the same parts
    [source, userId, hubData, queryClient, client, notice, t],
  )
  return { values, source, writable: source === 'hub' || source === 'device', set }
}

/** A hub without the methods: the change is kept on this device, where these preferences used to live. */
function writeDevice(patch: MediaPlaybackPrefsPatch, userId: string | null): void {
  const store = useMediaPrefsStore.getState()
  if (patch.autoplayNext !== undefined) store.setAutoplayNext(patch.autoplayNext)
  if (patch.stillWatching !== undefined) store.setStillWatching(patch.stillWatching)
  if (patch.stillWatchingAfter !== undefined) store.setStillWatchingAfter(patch.stillWatchingAfter)
  if (patch.audioLanguage !== undefined) store.setAudioLanguage(patch.audioLanguage)
  if (patch.subtitleLanguage !== undefined) store.setSubtitleLanguage(patch.subtitleLanguage)
  if (patch.introSkip !== undefined && userId !== null) store.setIntroSkip(userId, patch.introSkip)
}
