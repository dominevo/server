/**
 * Continuity between devices (planning#1518): the device a position was left on, the person's
 * playback preferences on the hub and the languages remembered inside a series.
 */
import { describe, expect, it } from 'vitest'
import {
  isDismissAnswer,
  isDeviceId,
  mintDeviceId,
  parseProgressDevice,
  pausedElsewhere,
  pausedWhen,
  readableDeviceName,
  withoutContinue,
  writeDevice,
} from '../media-continuity.js'
import { parseProgress } from '../media-model.js'
import { audioPickToRemember, chooseSeriesTracks, subtitlePickToRemember } from '../media-tracks.js'
import {
  DEFAULT_PLAYBACK_PREFS,
  devicePlaybackPrefs,
  handoverLook,
  handoverValues,
  hubHeldValues,
  hubPlaybackPrefs,
  NO_SERIES_LANGUAGE,
  parsePlaybackPrefs,
  parseSeriesLanguage,
} from '../media-playback-prefs.js'
import { DEFAULT_MEDIA_PREFS } from '../media-prefs-store.js'

const HERE = 'this-device-0001'
const THERE = { id: 'other-device-0002', name: 'Living room tablet' }
const progress = (over: Record<string, unknown> = {}) => ({
  itemId: 'm1',
  positionMs: 2_467_000,
  durationMs: 6_000_000,
  updatedAt: 1_000,
  watched: false,
  device: THERE,
  ...over,
})

describe('this device names itself', () => {
  it('mints an id the hub accepts, and a different one each time', () => {
    let n = 0
    const a = mintDeviceId(() => ((n += 7) % 100) / 100)
    const b = mintDeviceId(() => ((n += 13) % 100) / 100)
    expect(isDeviceId(a)).toBe(true)
    expect(a).toHaveLength(22)
    expect(a).not.toBe(b)
  })

  it('signs a write with the id and a readable name, or with nothing while the id is not read', () => {
    expect(writeDevice(null, 'Phone')).toBeNull()
    expect(writeDevice(HERE, '  Phone  ')).toEqual({ id: HERE, name: 'Phone' })
    expect(writeDevice(HERE, '   ')).toEqual({ id: HERE, name: null })
    expect(writeDevice(HERE, null)).toEqual({ id: HERE, name: null })
    expect(readableDeviceName('x'.repeat(80))).toHaveLength(64)
  })
})

describe('the device of a stored position', () => {
  it('is read from the hub, and is nothing for a hub or a write that names none', () => {
    expect(parseProgress(progress())?.device).toEqual(THERE)
    expect(parseProgress(progress({ device: null }))?.device).toBeNull()
    expect(parseProgress(progress({ device: undefined }))?.device).toBeNull()
    expect(parseProgressDevice({ id: 'a b', name: 'x' })).toBeNull()
    expect(parseProgressDevice({ id: THERE.id, name: 7 })).toEqual({ id: THERE.id, name: null })
  })
})

describe('"Paused on <device>"', () => {
  const ask = (
    over: Record<string, unknown> = {},
    onTv = false,
    thisDeviceId: string | null = HERE,
    resumeMs = 2_462_000,
    fresh = true,
  ) =>
    pausedElsewhere({
      progress: parseProgress(progress(over)),
      resumeMs,
      thisDeviceId,
      onTv,
      fresh,
    })

  it('is offered for a position left on another device', () => {
    expect(ask()).toEqual({
      deviceName: THERE.name,
      positionMs: 2_462_000,
      updatedAt: 1_000,
      playing: false,
    })
  })
  it('is "playing on" only when the hub says the device reported just now', () => {
    expect(ask({ recent: true })?.playing).toBe(true)
    expect(ask({ recent: false })?.playing).toBe(false)
    // a hub that does not say (an older one) never claims a playback
    expect(ask({ recent: 'yes' })?.playing).toBe(false)
    expect(parseProgress(progress())?.recent).toBeUndefined()
  })
  it('is not "playing on" from an answer too old to speak for the present', () => {
    expect(ask({ recent: true }, false, HERE, 2_462_000, false)?.playing).toBe(false)
  })
  it('names no device when the hub knows no name for it', () => {
    expect(ask({ device: { id: THERE.id, name: null } })?.deviceName).toBeNull()
  })
  it('is not offered for this device, a watched title, nothing to resume, or a write that names no device', () => {
    expect(ask({ device: { id: HERE, name: 'Me' } })).toBeNull()
    expect(ask({ watched: true })).toBeNull()
    expect(ask({}, false, HERE, 0)).toBeNull()
    expect(ask({ device: null })).toBeNull()
  })
  it('is not offered while the title runs on a TV, nor before this device knows its own id', () => {
    expect(ask({}, true)).toBeNull()
    expect(ask({}, false, null)).toBeNull()
  })
  it('says when: today, yesterday, or the date', () => {
    const now = new Date(2026, 2, 12, 9, 0).getTime()
    expect(pausedWhen(new Date(2026, 2, 12, 8, 5).getTime(), now, 'en').key).toBe(
      'media.paused.today',
    )
    const yesterday = pausedWhen(new Date(2026, 2, 11, 22, 14).getTime(), now, 'it')
    expect(yesterday.key).toBe('media.paused.yesterday')
    expect(yesterday.values.time).toBe('22:14')
    const older = pausedWhen(new Date(2026, 2, 3, 22, 14).getTime(), now, 'it')
    expect(older.key).toBe('media.paused.onDate')
    expect(older.values.date).toBe('3 marzo')
  })
})

describe("the person's playback preferences on the hub", () => {
  it('reads what the hub holds; a field never chosen takes the default; no answer is not an answer', () => {
    expect(parsePlaybackPrefs(null)).toBeNull()
    const hub = parsePlaybackPrefs({
      autoplayNext: false,
      audioLanguage: '',
      introSkip: 'auto',
      subtitleLook: null,
    })
    expect(hub).toEqual({
      autoplayNext: false,
      stillWatching: null,
      stillWatchingAfter: null,
      introSkip: 'auto',
      audioLanguage: '',
      subtitleLanguage: null,
      subtitleLook: null,
    })
    expect(hub === null ? null : hubPlaybackPrefs(hub)).toEqual({
      ...DEFAULT_PLAYBACK_PREFS,
      autoplayNext: false,
      introSkip: 'auto',
    })
  })

  it('tells a look never chosen from a hub that does not know looks', () => {
    expect(parsePlaybackPrefs({ subtitleLook: null })?.subtitleLook).toBeNull()
    const older = parsePlaybackPrefs({ audioLanguage: 'it' })
    expect(older?.subtitleLook).toBeUndefined()
    const mine = { ...DEFAULT_MEDIA_PREFS.subtitleLook, size: 135 }
    // this device's look plays, and nothing of it is handed over to a hub that cannot keep it
    expect(older === null ? null : hubPlaybackPrefs(older, mine).subtitleLook).toEqual(mine)
    expect(
      older === null
        ? null
        : handoverLook({ ...DEFAULT_PLAYBACK_PREFS, subtitleLook: mine }, older),
    ).toEqual({})
    expect(older === null ? null : hubHeldValues(older)).not.toHaveProperty('subtitleLook')
  })

  it('hands over only what the person changed on this device', () => {
    const untouched = devicePlaybackPrefs(DEFAULT_MEDIA_PREFS, 'u1')
    expect(untouched).toEqual(DEFAULT_PLAYBACK_PREFS)
    const HOLDS_NOTHING = {
      autoplayNext: null,
      stillWatching: null,
      stillWatchingAfter: null,
      introSkip: null,
      audioLanguage: null,
      subtitleLanguage: null,
      subtitleLook: null,
    }
    expect(handoverValues(untouched, HOLDS_NOTHING)).toEqual({})
    // a size kept before the looks is handed over on its own, under its own flag
    const large = { ...DEFAULT_MEDIA_PREFS.subtitleLook, size: 135 }
    expect(handoverValues({ ...untouched, subtitleLook: large }, HOLDS_NOTHING)).toEqual({})
    expect(handoverLook({ ...untouched, subtitleLook: large }, HOLDS_NOTHING)).toEqual({
      subtitleLook: large,
    })
    expect(handoverLook(untouched, HOLDS_NOTHING)).toEqual({})
    const held = { ...large, size: 80 }
    expect(
      handoverLook({ ...untouched, subtitleLook: large }, { ...HOLDS_NOTHING, subtitleLook: held }),
    ).toEqual({})
    const changed = devicePlaybackPrefs(
      {
        ...DEFAULT_MEDIA_PREFS,
        autoplayNext: false,
        subtitleLanguage: 'it',
        introSkipByUser: { u1: 'auto', u2: 'off' },
      },
      'u1',
    )
    expect(handoverValues(changed, HOLDS_NOTHING)).toEqual({
      autoplayNext: false,
      subtitleLanguage: 'it',
      introSkip: 'auto',
    })
    // what the hub already holds is not this device's to hand over (its copy here is the hub's own)
    expect(handoverValues(changed, { ...HOLDS_NOTHING, subtitleLanguage: 'en' })).toEqual({
      autoplayNext: false,
      introSkip: 'auto',
    })
  })
})

describe('the languages chosen inside a series', () => {
  const audioTracks = [
    { index: 0, language: 'eng' },
    { index: 1, language: 'jpn' },
    { index: 2, language: 'ita' },
  ]
  const textTracks = [
    { index: 0, language: 'eng' },
    { index: 1, language: 'ita' },
  ]
  const base = { audioTracks, textTracks, preferredAudio: 'it', preferredSubtitle: 'en' }

  it('nothing remembered: the preferred languages decide', () => {
    expect(chooseSeriesTracks({ ...base, series: NO_SERIES_LANGUAGE })).toEqual({
      audio: 2,
      text: null,
    })
  })
  it('the audio and the subtitles of the series win, each on its own', () => {
    expect(
      chooseSeriesTracks({
        ...base,
        series: { audioLanguage: 'ja', subtitleMode: 'language', subtitleLanguage: 'it' },
      }),
    ).toEqual({ audio: 1, text: 1 })
    expect(
      chooseSeriesTracks({
        ...base,
        preferredAudio: '',
        series: { audioLanguage: null, subtitleMode: 'off', subtitleLanguage: null },
      }),
    ).toEqual({ audio: null, text: null })
  })
  it('a language this episode lacks falls back to the preferred one', () => {
    expect(
      chooseSeriesTracks({
        ...base,
        series: { audioLanguage: 'fr', subtitleMode: 'language', subtitleLanguage: 'de' },
      }),
    ).toEqual({ audio: 2, text: null })
  })
  it('a pick is remembered by its language; a track that says none is not', () => {
    expect(audioPickToRemember(audioTracks, 1)).toEqual({ audioLanguage: 'jpn' })
    expect(audioPickToRemember([{ index: 0 }], 0)).toBeNull()
    expect(subtitlePickToRemember(textTracks, null)).toEqual({ subtitleMode: 'off' })
    expect(subtitlePickToRemember(textTracks, 1)).toEqual({
      subtitleMode: 'language',
      subtitleLanguage: 'ita',
    })
    expect(subtitlePickToRemember([{ index: 0 }], 0)).toBeNull()
  })
  it('reads what the hub remembers; no answer is not an answer', () => {
    expect(parseSeriesLanguage(undefined)).toBeNull()
    expect(parseSeriesLanguage({ audioLanguage: 'ja', subtitleMode: 'weird' })).toEqual({
      audioLanguage: 'ja',
      subtitleMode: null,
      subtitleLanguage: null,
    })
  })
})

describe('"Remove from Continue watching"', () => {
  const entry = (id: string, seriesId: string | null) => ({
    item: {
      id,
      kind: seriesId === null ? ('movie' as const) : ('episode' as const),
      title: id,
      year: null,
      seriesId,
      seasonNumber: null,
      episodeNumber: null,
      posterPath: null,
      backdropPath: null,
      addedAt: 1,
      durationMs: null,
      playable: true,
      progress: null,
    },
    progress: { itemId: id, positionMs: 5, durationMs: 10, updatedAt: 1, watched: false },
    upNext: false,
  })
  const row = [entry('m1', null), entry('e1', 's1'), entry('e2', 's1'), entry('e9', 's2')]

  it('takes a movie out and leaves the rest', () => {
    expect(withoutContinue(row, { id: 'm1', seriesId: null }).map((e) => e.item.id)).toEqual([
      'e1',
      'e2',
      'e9',
    ])
  })
  it('takes a series out whole, by any of its episodes', () => {
    expect(withoutContinue(row, { id: 'e2', seriesId: 's1' }).map((e) => e.item.id)).toEqual([
      'm1',
      'e9',
    ])
  })
  it('only a hub that says it removed the title did; no answer is a failure', () => {
    expect(isDismissAnswer({ dismissed: true })).toBe(true)
    expect(isDismissAnswer({ dismissed: false })).toBe(false)
    expect(isDismissAnswer(null)).toBe(false)
  })
})
