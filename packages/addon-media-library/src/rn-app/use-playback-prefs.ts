/**
 * use-playback-prefs — the playback preferences of the signed-in person. The hub keeps them; this
 * device keeps a copy, and that copy is what the player and the settings screen use whenever the
 * hub's values are not known: before it answers, when the read failed, or against a hub without
 * the methods (where the device is the only home, as before). The settings are therefore always
 * usable, and playback never waits.
 *
 * - A value read from the hub refreshes the device's copy.
 * - A change made while the hub's values are not known is kept on the device and sent as soon as
 *   the hub answers a read.
 * - The first time, the device hands the person's old device values to the hub, only where the hub
 *   holds nothing (`onlyUnset`). It is its own step: a hub that refuses it changes nothing on
 *   screen, and it is tried again at the next open. The subtitle look is handed over apart, under
 *   its own flag, to a hub that knows looks; against one that does not, the look stays here.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCapClient, useKitStorage } from '@dominevo/viewer-kit'
import type { MediaPlaybackPrefsPatch } from '@dominevo/types'
import {
  afterAnsweredWrite,
  afterRefusedWrite,
  devicePlaybackPrefs,
  handoverLook,
  handoverValues,
  hubHeldValues,
  hubPlaybackPrefs,
  parsePlaybackPrefs,
  sendableValues,
  shownValues,
  type HubPlaybackPrefs,
  type PlaybackPrefsValues,
} from './media-playback-prefs.js'
import { useMediaPrefsStore } from './media-prefs-store.js'
import { MEDIA_CAP, MEDIA_KEY } from './use-media.js'
import { useMyUserId } from './use-media-cast.js'
import { useMediaNotice } from './use-media-notice.js'
import { useMediaT } from './use-media-t.js'

/**
 * One cache entry per person: an answer read for one person is never shown to the next one signed
 * in on this device. `null` (the hub does not say who is signed in) has its own entry.
 */
export function playbackPrefsKey(userId: string | null): readonly unknown[] {
  return [...MEDIA_KEY, 'playbackPrefs', userId]
}
const HANDOVER_KEY = [...MEDIA_KEY, 'playbackPrefsHandover'] as const
export const HANDOVER_NAMESPACE = 'media'
export const HANDOVER_FLAG = 'playback-prefs-handed-over'
export const LOOK_HANDOVER_FLAG = 'subtitle-look-handed-over'

/**
 * Where the values come from: the hub; this device because the hub has no such methods
 * (`device`); or this device for now, because the hub has not answered (`pending`) or the read
 * failed (`failed`).
 */
export type PlaybackPrefsSource = 'hub' | 'device' | 'pending' | 'failed'

export interface PlaybackPrefsHandle {
  readonly values: PlaybackPrefsValues
  readonly source: PlaybackPrefsSource
  /** Always takes the change: on the hub when its values are known, else on this device. */
  readonly set: (patch: MediaPlaybackPrefsPatch) => void
  /** Ask the hub again (after a read that failed). */
  readonly retry: () => void
}

/** `null`: the hub has no such methods. */
type HubPrefs = HubPlaybackPrefs | null

interface UnsentChange {
  /** Who made it; it is sent only for the same person. */
  readonly userId: string | null
  readonly patch: MediaPlaybackPrefsPatch
}

/** What the person changed while the hub's values were not known; sent after the next read that answers. */
let unsent: UnsentChange | null = null
/** Writes on their way to the hub: while more than one runs, an answer speaks only for its own fields. */
let writing = 0

/** Forget what waits to be sent (specs only: each starts with nothing waiting). */
export function resetUnsentPlaybackPrefsForTests(): void {
  unsent = null
  writing = 0
}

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
  const refused = useRef((): void => undefined)
  refused.current = () => notice({ title: t('media.settings.saveFailed') })

  const prefsKey = useMemo(() => playbackPrefsKey(userId), [userId])
  const hub = useQuery({
    queryKey: prefsKey,
    staleTime: 60_000,
    queryFn: async (): Promise<HubPrefs> => {
      let known = parsePlaybackPrefs(await client.query(MEDIA_CAP, 'getPlaybackPrefs', {}))
      // What the person changed meanwhile goes first, so the hub's answer already carries it. Only
      // this person's read sends it: a read still running for nobody, or somebody else, leaves it.
      while (known !== null && unsent !== null && unsent.userId === userId) {
        const { patch } = unsent
        unsent = null
        const values = sendableValues(patch, known)
        if (Object.keys(values).length === 0) continue
        try {
          known =
            parsePlaybackPrefs(await client.mutate(MEDIA_CAP, 'setPlaybackPrefs', { values })) ??
            known
        } catch {
          // the hub answers reads and refused this write: its values are shown, the device's copy
          // goes back to them (also where the hub holds nothing), and the person is told
          useMediaPrefsStore.getState().setPlayback(shownValues(values, known), userId)
          refused.current()
        }
      }
      return known
    },
  })
  const hubData = hub.data
  // A read that failed stays "failed" while it is asked again: the line and its retry do not blink.
  const failed = hub.isError || hub.errorUpdateCount > 0
  const source: PlaybackPrefsSource =
    hubData === undefined ? (failed ? 'failed' : 'pending') : hubData === null ? 'device' : 'hub'
  const held = hubData ?? null

  // The device's copy follows the hub, so the latest values play when the hub cannot be reached.
  const deviceReady = device.hydrated
  const setPlayback = device.setPlayback
  useEffect(() => {
    if (held === null || !deviceReady) return
    setPlayback(hubHeldValues(held), userId)
  }, [held, deviceReady, setPlayback, userId])

  // The hand-over: once per person and device, apart from the read, so its failure hides nothing.
  const knowsLook = held !== null && held.subtitleLook !== undefined
  useQuery({
    queryKey: [...HANDOVER_KEY, userId, knowsLook],
    enabled: held !== null && userId !== null && deviceReady && storage.ready,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: async (): Promise<true> => {
      const mine = devicePlaybackPrefs(useMediaPrefsStore.getState(), userId)
      const handOver = async (
        flag: string,
        valuesFor: (known: HubPlaybackPrefs) => MediaPlaybackPrefsPatch,
      ): Promise<void> => {
        if ((await storage.getItem(flag)) !== null) return
        const known = queryClient.getQueryData<HubPrefs>(prefsKey) ?? null
        if (known === null) throw new Error('playback preferences not known')
        const values = valuesFor(known)
        if (Object.keys(values).length > 0) {
          const after = parsePlaybackPrefs(
            await client.mutate(MEDIA_CAP, 'setPlaybackPrefs', { values, onlyUnset: true }),
          )
          // not answered: the flag stays unset and the next open asks again
          if (after === null) throw new Error('playback preferences hand-over not answered')
          queryClient.setQueryData<HubPrefs>(prefsKey, after)
        }
        await storage.setItem(flag, String(Date.now()))
      }
      await handOver(HANDOVER_FLAG, (known) => handoverValues(mine, known))
      if (knowsLook) await handOver(LOOK_HANDOVER_FLAG, (known) => handoverLook(mine, known))
      return true
    },
  })

  const values = useMemo(
    () => (held === null ? deviceValues : hubPlaybackPrefs(held, deviceValues.subtitleLook)),
    [held, deviceValues],
  )

  const refetch = hub.refetch
  const retry = useCallback((): void => {
    void refetch()
  }, [refetch])

  const set = useCallback(
    (patch: MediaPlaybackPrefsPatch): void => {
      const before = queryClient.getQueryData<HubPrefs>(prefsKey)
      if (before === null) {
        // a hub without the methods: this device is where these preferences live
        useMediaPrefsStore.getState().setPlayback(patch, userId)
        return
      }
      if (before === undefined) {
        // the hub's values are not known: kept here, used here, and sent once the hub answers
        useMediaPrefsStore.getState().setPlayback(patch, userId)
        unsent = {
          userId,
          patch: { ...(unsent !== null && unsent.userId === userId ? unsent.patch : {}), ...patch },
        }
        if (queryClient.getQueryState(prefsKey)?.fetchStatus === 'idle') void refetch()
        return
      }
      // what this hub cannot keep lives on this device
      const sent = sendableValues(patch, before)
      if (before.subtitleLook === undefined && patch.subtitleLook !== undefined)
        useMediaPrefsStore.getState().setPlayback({ subtitleLook: patch.subtitleLook }, userId)
      if (Object.keys(sent).length === 0) return
      // shown at once; a refusal puts back only what this change touched
      writing += 1
      queryClient.setQueryData<HubPrefs>(prefsKey, { ...before, ...sent })
      client.mutate(MEDIA_CAP, 'setPlaybackPrefs', { values: sent }).then(
        (raw) => {
          writing -= 1
          const answered = parsePlaybackPrefs(raw)
          if (answered === null) return
          queryClient.setQueryData<HubPrefs>(prefsKey, (current) =>
            current === null || current === undefined || writing === 0
              ? answered
              : afterAnsweredWrite(current, sent, answered),
          )
        },
        () => {
          writing -= 1
          queryClient.setQueryData<HubPrefs>(prefsKey, (current) =>
            current === null || current === undefined
              ? current
              : afterRefusedWrite(current, sent, before),
          )
          // the device copied the refused value while it was shown: back to what is shown now
          const shown = queryClient.getQueryData<HubPrefs>(prefsKey)
          if (shown !== null && shown !== undefined)
            useMediaPrefsStore.getState().setPlayback(shownValues(sent, shown), userId)
          refused.current()
        },
      )
    },
    [userId, prefsKey, queryClient, client, refetch],
  )
  return { values, source, set, retry }
}
