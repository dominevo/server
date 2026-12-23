import { describe, expect, it } from 'vitest'
import {
  deviceKind,
  judgePlayability,
  otherPlatformsThatPlay,
  resolutionLabel,
  type ProbedFile,
  type ProbedStream,
} from '../media-playability.js'

function stream(over: Partial<ProbedStream> & Pick<ProbedStream, 'kind' | 'codec'>): ProbedStream {
  return { height: null, ...over }
}

function file(
  container: string | null,
  streams: readonly ProbedStream[],
  probed = true,
): ProbedFile {
  return { container, probed, streams }
}

const H264_AAC_MP4 = file('mp4', [
  stream({ kind: 'video', codec: 'h264', height: 1080 }),
  stream({ kind: 'audio', codec: 'aac' }),
])

describe('judgePlayability — what this device does with the probed file', () => {
  it('plays an ordinary file everywhere', () => {
    for (const platform of ['ios', 'android', 'web']) {
      expect(judgePlayability(H264_AAC_MP4, platform)).toEqual({ verdict: 'plays' })
    }
  })
  it('an iPhone cannot open a container it does not read, and says it is the container', () => {
    const mkv = file('mkv', H264_AAC_MP4.streams)
    expect(judgePlayability(mkv, 'ios')).toEqual({ verdict: 'cannot', part: 'container' })
    expect(judgePlayability(mkv, 'android')).toEqual({ verdict: 'plays' })
  })
  it('names the picture when the video format is one the device never plays', () => {
    const old = file('mp4', [
      stream({ kind: 'video', codec: 'vc1' }),
      stream({ kind: 'audio', codec: 'aac' }),
    ])
    expect(judgePlayability(old, 'web')).toEqual({ verdict: 'cannot', part: 'video' })
  })
  it('names the sound only when NO audio track can play', () => {
    const dtsOnly = file('mp4', [
      stream({ kind: 'video', codec: 'h264' }),
      stream({ kind: 'audio', codec: 'dts' }),
    ])
    const dtsAndAac = file('mp4', [...dtsOnly.streams, stream({ kind: 'audio', codec: 'aac' })])
    expect(judgePlayability(dtsOnly, 'web')).toEqual({ verdict: 'cannot', part: 'audio' })
    expect(judgePlayability(dtsAndAac, 'web')).toEqual({ verdict: 'plays' })
  })
  it('is unsure, never a refusal, about a format that depends on the device', () => {
    const hevcWeb = file('mp4', [
      stream({ kind: 'video', codec: 'hevc' }),
      stream({ kind: 'audio', codec: 'aac' }),
    ])
    expect(judgePlayability(hevcWeb, 'web')).toEqual({ verdict: 'unsure', part: 'video' })
  })
  it('a file that was never probed, or no file at all, is tried: nothing is known against it', () => {
    expect(judgePlayability(null, 'ios')).toEqual({ verdict: 'plays' })
    expect(judgePlayability(file('mkv', [], false), 'ios')).toEqual({ verdict: 'plays' })
    expect(judgePlayability(file(null, H264_AAC_MP4.streams), 'ios')).toEqual({ verdict: 'plays' })
  })
  it('reads codec and container names whatever their case', () => {
    const shouted = file('MKV', [stream({ kind: 'video', codec: 'H264' })])
    expect(judgePlayability(shouted, 'ios')).toEqual({ verdict: 'cannot', part: 'container' })
  })
})

describe('otherPlatformsThatPlay — the actions that do work', () => {
  it('lists the other kinds of device KNOWN to play the file, never this one nor a "depends"', () => {
    const mkv = file('mkv', H264_AAC_MP4.streams)
    // a browser may or may not open this container: it is not promised
    expect(otherPlatformsThatPlay(mkv, 'ios')).toEqual(['android'])
    expect(otherPlatformsThatPlay(H264_AAC_MP4, 'ios')).toEqual(['android', 'web'])
  })
  it('is empty when nothing else is known to play it', () => {
    const odd = file('avi', [stream({ kind: 'video', codec: 'vc1' })])
    expect(otherPlatformsThatPlay(odd, 'web')).toEqual([])
  })
})

describe('deviceKind — the word the message uses for this device', () => {
  it('a narrow app window is a phone, a wide one a tablet', () => {
    expect(deviceKind('ios', 390)).toBe('phone')
    expect(deviceKind('android', 800)).toBe('tablet')
  })
  it('a browser is a computer unless it is phone-narrow', () => {
    expect(deviceKind('web', 900)).toBe('computer')
    expect(deviceKind('web', 390)).toBe('phone')
  })
})

describe('resolutionLabel — the plain badge', () => {
  it('reads the picture height as a resolution, 4K from 2160', () => {
    expect(resolutionLabel(H264_AAC_MP4)).toBe('1080p')
    expect(
      resolutionLabel(file('mp4', [stream({ kind: 'video', codec: 'hevc', height: 2160 })])),
    ).toBe('4K')
  })
  it('is absent when the height is unknown', () => {
    expect(resolutionLabel(null)).toBeNull()
    expect(resolutionLabel(file('mp4', [stream({ kind: 'audio', codec: 'aac' })]))).toBeNull()
  })
})
