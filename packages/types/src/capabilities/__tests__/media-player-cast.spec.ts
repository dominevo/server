import { describe, it, expect } from 'vitest'
import {
  mediaPlayerCapability,
  MediaPlayerStatusSchema,
  MediaPlayerAcceptedFormatsSchema,
} from '../media-player.cap.js'
import { DeviceFeature } from '../../device/device-type.js'
import { DEVICE_FEATURE_REQUIREMENTS } from '../../device/device-feature-requirements.js'

const playInput = mediaPlayerCapability.methods.playMedia.input

const track = {
  url: 'http://hub/sub.vtt',
  language: 'it',
  label: 'Italiano',
  format: 'webvtt' as const,
}

describe('media-player cast load', () => {
  it('parses the full cast input', () => {
    const r = playInput.safeParse({
      deviceId: 3,
      mediaId: 'http://hub/m.mp4',
      mediaType: 'movie',
      startPositionMs: 5000,
      contentType: 'video/mp4',
      title: 'A film',
      imageUrl: 'http://hub/p.jpg',
      subtitles: [track],
      activeSubtitleIndex: 0,
      audioTrackIndex: 1,
    })
    expect(r.success).toBe(true)
  })

  it('accepts a null activeSubtitleIndex', () => {
    expect(
      playInput.safeParse({
        deviceId: 3,
        mediaId: 'x',
        mediaType: 'movie',
        activeSubtitleIndex: null,
      }).success,
    ).toBe(true)
  })

  it('rejects 17 subtitles', () => {
    const r = playInput.safeParse({
      deviceId: 3,
      mediaId: 'x',
      mediaType: 'movie',
      subtitles: Array.from({ length: 17 }, () => track),
    })
    expect(r.success).toBe(false)
  })

  it('rejects a negative startPositionMs', () => {
    expect(
      playInput.safeParse({ deviceId: 3, mediaId: 'x', mediaType: 'movie', startPositionMs: -1 })
        .success,
    ).toBe(false)
  })
})

describe('media-player status contentId', () => {
  it('defaults to null when omitted', () => {
    const r = MediaPlayerStatusSchema.parse({
      state: 'idle',
      volumeLevel: null,
      isMuted: null,
      source: '',
      availableSources: [],
      currentMedia: null,
      position: null,
      duration: null,
      shuffle: null,
      repeat: null,
      lastChangedAt: 0,
    })
    expect(r.contentId).toBeNull()
  })
})

describe('media-player accepted formats', () => {
  const formats = {
    containers: ['mp4', 'mkv'],
    videoCodecs: ['h264', 'hevc'],
    audioCodecs: ['aac', 'ac3', 'eac3', 'opus'],
    subtitleFormats: ['webvtt'],
    maxHeight: 2160,
    hdr: true,
  }

  it('parses getAcceptedFormats output', () => {
    expect(MediaPlayerAcceptedFormatsSchema.safeParse(formats).success).toBe(true)
    expect(
      mediaPlayerCapability.methods.getAcceptedFormats.output.safeParse({
        ...formats,
        maxHeight: null,
      }).success,
    ).toBe(true)
  })

  it('binds the feature to getAcceptedFormats', () => {
    expect(DEVICE_FEATURE_REQUIREMENTS[DeviceFeature.MediaPlayerAcceptedFormats]).toEqual({
      kind: 'cap',
      authority: 'reported',
      cap: 'media-player',
      methods: ['getAcceptedFormats'],
    })
  })
})
