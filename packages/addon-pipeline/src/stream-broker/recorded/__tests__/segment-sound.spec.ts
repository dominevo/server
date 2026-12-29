/** The packets of the sound in a recorded fragment, and what our encoder makes of them (planning#1368). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { spawnEncoderChild } from '../../aac/aac-encoder-child.js'
import { opusPacketMs } from '../../aac/ogg-opus.js'
import { SharedEncoder } from '../../camera-sound/shared-encoder.js'
import type { SoundFrame } from '../../camera-sound/sound-frame.js'
import { readFragmentSound, soundOfFragment } from '../segment-sound.js'

const fragment = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(join(__dirname, 'fixtures', name)))
/** Two seconds each: the shapes that a recorder writes, and wrote before. */
const OPUS = fragment('fragment-opus.m4s')
const AAC = fragment('fragment-aac.m4s')
const MUTE = fragment('fragment-without-sound.m4s')

describe('the sound of a recorded fragment', () => {
  it('Opus: every packet with its moment and its length', () => {
    const packets = readFragmentSound(OPUS)
    expect(packets.length).toBeGreaterThanOrEqual(100)
    expect(new Set(packets.map(({ sound }) => sound.kind))).toEqual(new Set(['opus']))
    for (const [at, { data, ptsMs, sound }] of packets.slice(0, 100).entries()) {
      expect(sound).toMatchObject({ channels: 1, durationMs: 20 })
      expect(Math.abs(ptsMs - at * 20)).toBeLessThan(10)
      expect(data.byteLength).toBeGreaterThan(2)
    }
  })

  it('AAC: with the config that the file declares, which goes to the page as it is', () => {
    const packets = readFragmentSound(AAC)
    expect(packets.length).toBeGreaterThan(30)
    const [first] = packets
    expect(first?.sound).toMatchObject({
      kind: 'aac',
      durationMs: 64,
      config: { codec: 'aac', sampleRate: 16_000, channels: 1, codecString: 'mp4a.40.2' },
    })
  })

  it('none: said all along the fragment, wherever it is entered', () => {
    const said = readFragmentSound(MUTE)
    expect(said.map(({ ptsMs }) => ptsMs)).toEqual([0, 500, 1_000, 1_500])
    expect(said.every(({ sound }) => sound.kind === 'none' && sound.reason === 'no-track')).toBe(
      true,
    )
  })

  it('is known from the bytes, and not known from bytes that are no fragment', () => {
    expect([OPUS, AAC, MUTE].map(soundOfFragment)).toEqual(['opus', 'aac', 'no-track'])
    expect(soundOfFragment(new Uint8Array(4_000).fill(7))).toBeNull()
  })

  it('knows the length of an Opus packet by its first byte', () => {
    const ms = (...bytes: number[]): number | null => opusPacketMs(Uint8Array.from(bytes))
    // SILK 60 ms, hybrid 10 ms, CELT 2.5 ms and 20 ms, two frames, three frames; and no packet.
    expect([ms(3 << 3), ms(12 << 3), ms(16 << 3), ms(31 << 3)]).toEqual([60, 10, 2.5, 20])
    expect([ms((31 << 3) | 1), ms((31 << 3) | 3, 3)]).toEqual([40, 60])
    expect([ms(), ms((3 << 3) | 3, 48)]).toEqual([null, null])
  })
})

it('Opus packets come out of our encoder as AAC, each frame at the moment it was heard', async () => {
  const T0 = 1_700_000_000_000
  const frames: SoundFrame[] = []
  const logger = specLogger()
  const encoder = new SharedEncoder({
    ...{ deviceId: 7, logger, spawn: spawnEncoderChild, now: () => performance.now() },
    ffmpegPath: () => process.env['DOMINEVO_FFMPEG_PATH'] ?? 'ffmpeg',
    onFrame: (frame) => frames.push(frame),
    onFailed: () => {},
  })
  const packets = readFragmentSound(OPUS)
  for (const { data, ptsMs, sound } of packets) {
    if (sound.kind !== 'opus') throw new Error('not the fixture')
    const input = { encoding: 'ogg', sampleRate: 48_000, channels: sound.channels } as const
    encoder.feed({ data: Buffer.from(data), input, durationMs: sound.durationMs }, T0 + ptsMs)
  }
  await expect.poll(() => frames.length, { timeout: 10_000 }).toBeGreaterThan(55)
  encoder.stop()
  expect(logger.warn).not.toHaveBeenCalled()
  expect(frames[0]?.config).toMatchObject({ codec: 'aac', sampleRate: 32_000 })
  for (const [at, { heardAtMs }] of frames.slice(0, 55).entries()) {
    expect(Math.abs(heardAtMs - (T0 + at * 32))).toBeLessThan(10)
  }
}, 20_000)
