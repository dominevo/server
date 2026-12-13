import { EventEmitter } from 'node:events'
import type { spawn as nodeSpawn } from 'node:child_process'
import type { EncodedPacket } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  type AudioClipFormat,
  EVENT_AUDIO_MAX_BYTES,
  audioWindowOf,
  eventAudioFfmpegPlan,
  produceEventAudio,
  selectAudioWindow,
  wrapAdts,
} from '../stream-broker/event-audio-clip.js'

function frame(pts: number, data: number[] = [1, 2, 3, 4]): EncodedPacket {
  return {
    type: 'audio',
    data: Buffer.from(data),
    pts,
    dts: pts,
    keyframe: false,
    codec: 'aac',
  }
}

interface FakeRun {
  readonly args: string[]
  stdin: Buffer
}

function fakeSpawn(reply: { code: number; out: Buffer }): {
  spawnFn: typeof nodeSpawn
  runs: FakeRun[]
} {
  const runs: FakeRun[] = []
  const spawnFn = ((_path: string, args: string[]) => {
    const proc = new EventEmitter() as EventEmitter & Record<string, unknown>
    const stdout = new EventEmitter()
    const stderr = new EventEmitter()
    const run: FakeRun = { args, stdin: Buffer.alloc(0) }
    runs.push(run)
    proc['stdout'] = stdout
    proc['stderr'] = stderr
    proc['exitCode'] = null
    proc['signalCode'] = null
    proc['kill'] = () => true
    proc['stdin'] = Object.assign(new EventEmitter(), {
      end: (b: Buffer) => {
        run.stdin = Buffer.from(b)
        setImmediate(() => {
          stdout.emit('data', reply.out)
          proc.emit('close', reply.code)
        })
      },
      destroy: () => {},
    })
    return proc
  }) as unknown as typeof nodeSpawn
  return { spawnFn, runs }
}

const AAC: AudioClipFormat = { codec: 'aac', sampleRate: 16000, channels: 1 }
const base = {
  deviceId: 7,
  muted: false,
  hasAudioTrack: true,
  format: AAC,
  frames: [frame(1000), frame(2000), frame(9000)],
  window: { fromTs: 900, toTs: 2500 },
  ffmpegPath: '/bin/ffmpeg',
}

describe('selectAudioWindow', () => {
  it('keeps only frames inside the video coverage', () => {
    const got = selectAudioWindow(base.frames, base.window)
    expect(got.map((f) => f.pts)).toEqual([1000, 2000])
  })
})

describe('wrapAdts', () => {
  it('adds a 7-byte ADTS header carrying the length, rate and channels', () => {
    const out = wrapAdts(Buffer.from([9, 9, 9]), AAC)
    expect(out.length).toBe(10)
    expect(out[0]).toBe(0xff)
    expect(out[1]! & 0xf0).toBe(0xf0)
    expect((out[2]! >> 2) & 0xf).toBe(8) // 16000 Hz
    const len = ((out[3]! & 3) << 11) | (out[4]! << 3) | (out[5]! >> 5)
    expect(len).toBe(10)
  })
  it('leaves an already framed frame alone', () => {
    const framed = Buffer.from([0xff, 0xf1, 0x40, 0x40, 0x01, 0x1f, 0xfc, 1])
    expect(wrapAdts(framed, AAC)).toBe(framed)
  })
})

describe('eventAudioFfmpegPlan', () => {
  it('copies AAC', () => {
    const plan = eventAudioFfmpegPlan(AAC)
    expect(plan?.mode).toBe('copy')
    expect(plan?.args.join(' ')).toContain('-f aac -i pipe:0 -c:a copy')
    expect(plan?.args.join(' ')).toContain('-movflags frag_keyframe+empty_moov -f mp4 pipe:1')
  })
  it('transcodes PCMU and PCMA to 16k mono AAC', () => {
    const u = eventAudioFfmpegPlan({
      codec: 'pcmu',
      sampleRate: 8000,
      channels: 1,
    })
    expect(u?.mode).toBe('encode')
    expect(u?.args.join(' ')).toContain(
      '-f mulaw -ar 8000 -ac 1 -i pipe:0 -c:a aac -b:a 32k -ar 16000 -ac 1',
    )
    const a = eventAudioFfmpegPlan({
      codec: 'pcma',
      sampleRate: 8000,
      channels: 1,
    })
    expect(a?.args.join(' ')).toContain('-f alaw')
  })
  it('refuses Opus', () => {
    expect(eventAudioFfmpegPlan({ codec: 'opus', sampleRate: 48000, channels: 2 })).toBeNull()
  })
})

describe('produceEventAudio', () => {
  it('feeds ffmpeg only the window, ADTS-wrapped, and returns the mp4', async () => {
    const { spawnFn, runs } = fakeSpawn({ code: 0, out: Buffer.from('M4A') })
    const res = await produceEventAudio({ ...base, spawnFn })
    expect(res).toEqual({
      bytes: new Uint8Array(Buffer.from('M4A')),
      mode: 'copy',
    })
    expect(runs).toHaveLength(1)
    expect(runs[0]!.stdin.length).toBe(2 * (4 + 7))
  })
  it('answers in order: muted, no track, codec, nothing retained, no ffmpeg', async () => {
    const { spawnFn, runs } = fakeSpawn({ code: 0, out: Buffer.from('x') })
    const call = (over: object) => produceEventAudio({ ...base, spawnFn, ...over })
    expect(await call({ muted: true, hasAudioTrack: false })).toEqual({
      omitted: 'muted',
    })
    expect(await call({ hasAudioTrack: false })).toEqual({
      omitted: 'no-audio-track',
    })
    expect(await call({ format: { codec: 'opus', sampleRate: 48000, channels: 2 } })).toEqual({
      omitted: 'codec-unsupported',
    })
    expect(await call({ frames: [] })).toEqual({ omitted: 'not-retained' })
    expect(await call({ ffmpegPath: null })).toEqual({ omitted: 'no-ffmpeg' })
    expect(runs).toHaveLength(0)
  })
  it('names an ffmpeg failure', async () => {
    const { spawnFn } = fakeSpawn({ code: 1, out: Buffer.alloc(0) })
    expect(await produceEventAudio({ ...base, spawnFn })).toEqual({
      omitted: 'encode-failed',
    })
  })
  it('refuses an artifact over the byte budget', async () => {
    const { spawnFn } = fakeSpawn({
      code: 0,
      out: Buffer.alloc(EVENT_AUDIO_MAX_BYTES + 1, 1),
    })
    expect(await produceEventAudio({ ...base, spawnFn })).toEqual({
      omitted: 'over-budget',
    })
  })
})

describe('audioWindowOf (planning#1172)', () => {
  it('is the coverage itself when the newest video packet arrived at the cut instant', () => {
    expect(audioWindowOf({ fromTs: 1000, toTs: 9000 }, 10_000, 10_000)).toEqual({
      fromTs: 1000,
      toTs: 9000,
    })
    expect(audioWindowOf({ fromTs: 1000, toTs: 9000 }, 10_000, null)).toEqual({
      fromTs: 1000,
      toTs: 9000,
    })
  })

  it('shifts back by how long the video had been silent, so audio matches the picture', () => {
    // coverage pins the newest video packet to now, but it arrived 4 s ago
    expect(audioWindowOf({ fromTs: 1000, toTs: 9000 }, 10_000, 6000)).toEqual({
      fromTs: -3000,
      toTs: 5000,
    })
  })

  it('never shifts forward for an arrival stamped after the cut', () => {
    expect(audioWindowOf({ fromTs: 1000, toTs: 9000 }, 10_000, 10_500)).toEqual({
      fromTs: 1000,
      toTs: 9000,
    })
  })
})
