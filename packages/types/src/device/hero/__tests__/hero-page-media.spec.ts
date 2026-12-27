/** What the page of a media player is told beyond its rows (planning#1422). */
import { describe, expect, it } from 'vitest'
import {
  MEDIA_PLAYER_NOT_READ_AT,
  type MediaPlayerStatus,
} from '../../../capabilities/media-player.cap.js'
import { DeviceFeature, DeviceType } from '../../device-type.js'
import type { HeroModelInput } from '../build-hero-model.js'
import { buildWire, NOW } from './hero-test-kit.js'

const STATUS: MediaPlayerStatus = {
  state: 'playing',
  stateSource: 'reported',
  assumedFields: [],
  volumeLevel: 30,
  isMuted: false,
  muteReadback: true,
  source: 'Radio',
  availableSources: ['Radio', 'Line in'],
  sources: [],
  keys: [],
  currentMedia: { title: 'Song', artist: 'Singer', album: 'Record', type: 'music' },
  position: 60_000,
  duration: 200_000,
  shuffle: null,
  repeat: null,
  positionUpdatedAt: NOW - 5_000,
  contentId: null,
  idleReason: null,
  lastChangedAt: NOW - 90_000,
}
const ALL = [
  DeviceFeature.MediaPlayerPower,
  DeviceFeature.MediaPlayerPrevious,
  DeviceFeature.MediaPlayerNext,
  DeviceFeature.MediaPlayerVolume,
  DeviceFeature.MediaPlayerVolumeStep,
  DeviceFeature.MediaPlayerMute,
  DeviceFeature.MediaPlayerSeek,
  DeviceFeature.MediaPlayerSelectSource,
]
const part = (status: Partial<MediaPlayerStatus> | null, more: Partial<HeroModelInput> = {}) =>
  buildWire({
    device: { id: 7, type: DeviceType.MediaPlayer, role: null, name: 'Dev', online: true },
    caps: ['media-player'],
    features: ALL,
    slices: status === null ? {} : { 'media-player': { ...STATUS, ...status } },
    now: NOW,
    remoteCommands: 0,
    access: { canActuate: true },
    ...more,
  }).page?.media
const keys = (...args: Parameters<typeof part>) => part(...args)?.transport.map((a) => a.id)

describe('the page part of a media player', () => {
  it('says the state in the words of the web card, and unknown is never off', () => {
    expect(part({})).toMatchObject({ phase: 'on', title: { en: 'Playing' }, track: 'Song' })
    expect(part({ state: 'paused' })?.title.en).toBe('Paused')
    expect(part({ state: 'idle' })?.title.en).toBe('On')
    expect(part({ state: 'standby' })).toMatchObject({
      phase: 'off',
      title: { en: 'Off' },
      since: NOW - 90_000,
    })
    expect(part(null)?.phase).toBe('unknown')
    // Placeholders until the first reading.
    expect(part({ state: 'off', lastChangedAt: MEDIA_PLAYER_NOT_READ_AT })?.phase).toBe('unknown')
  })

  it('has the one key that applies, between previous and next', () => {
    expect(keys({})).toEqual(['playback.previous', 'playback.pause', 'playback.next'])
    expect(keys({ state: 'paused' })).toEqual([
      'playback.previous',
      'playback.play',
      'playback.next',
    ])
  })

  it('a player that is only reported on has Play, whatever it declares', () => {
    const plain = part({ state: 'on' }, { features: [] })
    expect(plain?.transport.map((a) => [a.id, a.emphasis])).toEqual([
      ['playback.play', 'primary'],
      ['playback.pause', 'normal'],
    ])
  })

  it('off, it names the keys, the volume and the sources the web card draws, none the main one', () => {
    for (const state of ['off', 'standby'] as const) {
      const off = part({ state })
      expect(off?.transport.map((a) => [a.id, a.emphasis])).toEqual([
        ['playback.previous', 'normal'],
        ['playback.play', 'normal'],
        ['playback.next', 'normal'],
      ])
      expect(off).toMatchObject({
        phase: 'off',
        seek: null,
        volume: { level: 30, mute: { reads: true } },
        source: { current: 'Radio', options: ['Radio', 'Line in'] },
      })
    }
  })

  it('says shuffle and repeat in every state, when the player declares and reports them', () => {
    const features = [...ALL, DeviceFeature.MediaPlayerShuffle, DeviceFeature.MediaPlayerRepeat]
    for (const state of ['playing', 'off'] as const) {
      expect(part({ state, shuffle: true, repeat: 'one' }, { features })).toMatchObject({
        shuffle: {
          on: true,
          turnOff: { call: { method: 'setShuffle', args: { shuffle: false } } },
        },
        repeat: { current: 'one', options: ['off', 'all', 'one'], call: { method: 'setRepeat' } },
      })
    }
    expect(part({ state: 'off' }, { features })).toMatchObject({ shuffle: null, repeat: null })
    expect(part({ shuffle: true, repeat: 'one' })).toMatchObject({ shuffle: null, repeat: null })
  })

  it('a state that is only guessed, or not known, gets separate keys and no main one', () => {
    const features = [DeviceFeature.MediaPlayerStop]
    const blind = part({ stateSource: 'assumed', assumedFields: ['state'] }, { features })
    expect(blind?.transport.map((a) => a.id)).toEqual([
      'playback.play',
      'playback.pause',
      'playback.stop',
    ])
    expect(blind?.transport.every((a) => a.emphasis === 'normal')).toBe(true)
    expect(keys(null, { features })).toEqual(['playback.play', 'playback.pause', 'playback.stop'])
  })

  it('offers nothing the player does not declare or its provider does not implement', () => {
    expect(part({}, { features: [] })).toMatchObject({
      seek: null,
      volume: null,
      source: { call: null },
    })
    const implementedMethods = { 'media-player': ['play', 'pause'] }
    expect(part({}, { implementedMethods })).toMatchObject({
      seek: null,
      volume: null,
      source: { options: [], call: null },
    })
    expect(keys({}, { implementedMethods })).toEqual(['playback.pause'])
  })

  it('slides from a level it knows, and steps when there is none', () => {
    expect(part({})?.volume).toMatchObject({ level: 30, set: { max: 100 }, down: null, up: null })
    const silent = part({ volumeLevel: null })?.volume
    expect(silent).toMatchObject({ level: null, set: null })
    expect(silent?.up?.call.method).toBe('volumeUp')
    // Not read at all: the keys are still there.
    expect(part(null)?.volume).toMatchObject({
      level: null,
      set: null,
      down: { id: 'volume.down' },
    })
  })

  it('claims a mute only when the player reads it back', () => {
    expect(part({ isMuted: true })?.volume?.mute).toMatchObject({ reads: true, on: true })
    expect(part({ isMuted: true, muteReadback: false })?.volume?.mute).toMatchObject({
      reads: false,
      on: null,
    })
  })

  it('says where the track is, and from when it moves on', () => {
    expect(part({})?.seek).toMatchObject({
      position: 60_000,
      duration: 200_000,
      playingSince: NOW - 5_000,
    })
    expect(part({ state: 'paused' })?.seek?.playingSince).toBeNull()
    expect(part({ duration: null })?.seek).toBeNull()
  })

  it('lists the sources', () => {
    expect(part({})?.source).toMatchObject({ current: 'Radio', options: ['Radio', 'Line in'] })
  })
})
