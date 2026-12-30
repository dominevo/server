import { beforeEach, expect, it, vi } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import { aacLcConfig } from '../../aac/audio-config.js'
import { FakeClock } from '../../media-session/__tests__/fixtures/fake-clock.js'
import { SoundTaps, type SoundTrack, soundTrackOf } from '../../stream-broker/sound-tap.js'
import { CameraSounds } from '../camera-sounds.js'
import type { SilenceReason, SoundFrame, SoundListening } from '../sound-frame.js'
import { type FakeEncoders, fakeEncoders } from './fixtures/fake-encoder.js'

const DEVICE = 7
const G711: SoundTrack = { kind: 'g711', encoding: 'mulaw', sampleRate: 8_000, channels: 1 }
const AAC: SoundTrack = {
  kind: 'aac',
  config: aacLcConfig({ sampleRate: 16_000, channels: 1 })!,
}

class Ear {
  readonly frames: SoundFrame[] = []
  readonly silences: SilenceReason[] = []
  onFrame = (frame: SoundFrame): void => void this.frames.push(frame)
  onSilence = (reason: SilenceReason): void => void this.silences.push(reason)
}

let clock: FakeClock
let encoders: FakeEncoders
let brokers: Record<string, SoundTaps>
let demand: ReturnType<typeof vi.fn<() => void>>
let letGo: ReturnType<typeof vi.fn<(deviceId: number, camStreamId: string) => void>>
let sounds: CameraSounds

beforeEach(() => {
  clock = new FakeClock()
  encoders = fakeEncoders()
  demand = vi.fn<() => void>()
  letGo = vi.fn<(deviceId: number, camStreamId: string) => void>()
  brokers = { high: new SoundTaps(demand), low: new SoundTaps(demand) }
  sounds = new CameraSounds({
    ...{ logger: specLogger(), spawn: encoders.spawn, ffmpegPath: () => 'ffmpeg' },
    ...{ clock, brokerOf: async (_device, id) => brokers[id] ?? null, letGo },
    brokerIfAny: (_device, id) => brokers[id] ?? null,
  })
})

const settle = async (): Promise<void> => {
  for (let n = 0; n < 5; n += 1) await Promise.resolve()
}

const listen = async (stream = 'low'): Promise<{ ear: Ear; on: SoundListening }> => {
  const ear = new Ear()
  const on = sounds.listen(DEVICE, stream, ear)
  await settle()
  return { ear, on }
}

/** 64 ms of sound on these streams, `count` times. */
function speak(count: number, on: readonly string[] = ['low', 'high']): void {
  for (let n = 0; n < count; n += 1) {
    clock.advance(64)
    for (const id of on) brokers[id]?.push([Buffer.alloc(512, 0x55)], clock.now())
  }
}

function track(kind: SoundTrack): void {
  for (const taps of Object.values(brokers)) taps.setTrack(kind)
}

it('starts nothing for a camera that nobody listens to, whoever asks if it has sound', async () => {
  track(G711)
  expect(await sounds.find(DEVICE, ['low'], new AbortController().signal)).toBe('low')
  speak(20)
  expect(encoders.made).toHaveLength(0)
  expect(demand).not.toHaveBeenCalled()
})

it('encodes once for two listeners on two qualities, and ends with the last one', async () => {
  track(G711)
  const first = await listen('low')
  const second = await listen('high')
  speak(4)
  expect(encoders.made).toHaveLength(1)
  encoders.made[0]?.puts(4)
  expect(first.ear.frames).toHaveLength(3)
  expect(second.ear.frames).toEqual(first.ear.frames)
  first.on.close()
  expect(encoders.alive).toHaveLength(1)
  second.on.close()
  expect(encoders.alive).toHaveLength(0)
  expect(sounds.size).toBe(0)
  await settle()
  expect([brokers.low?.listening, brokers.high?.listening]).toEqual([0, 0])
})

it('says when the samples of a frame were heard, without the delay of the encoder', async () => {
  track(G711)
  const { ear } = await listen()
  speak(4)
  encoders.made[0]?.puts(3)
  expect(ear.frames.map(({ heardAtMs }) => heardAtMs)).toEqual([0, 32])
})

it('forwards AAC as it is, with what was held, and starts no encoder', async () => {
  track(AAC)
  speak(5)
  const { ear, on } = await listen()
  expect(on.held()).toHaveLength(5)
  expect(ear.frames).toHaveLength(5)
  speak(2)
  expect(ear.frames.map(({ heardAtMs }) => heardAtMs)).toEqual([0, 64, 128, 192, 256, 320, 384])
  expect(ear.frames[0]?.data).toEqual(Buffer.alloc(512, 0x55))
  expect(encoders.made).toHaveLength(0)
})

it('lets go of a stream that only its sound would keep, without a frame twice or a gap', async () => {
  track(AAC)
  const first = await listen('high')
  const second = await listen('low')
  speak(5)
  first.on.close()
  speak(1)
  await settle()
  speak(5)
  expect([brokers.high?.listening, brokers.low?.listening]).toEqual([0, 1])
  expect(second.ear.frames.map(({ heardAtMs }) => heardAtMs)).toEqual(
    Array.from({ length: 11 }, (_, n) => n * 64),
  )
})

it('says that the sound stopped, and goes on when it is back', async () => {
  track(AAC)
  const { ear } = await listen()
  speak(3)
  clock.advance(5_000)
  expect(ear.silences).toEqual(['failed'])
  speak(1)
  expect(ear.frames).toHaveLength(4)
  brokers.low?.setTrack(null)
  brokers.low?.setTrack({ kind: 'unsupported' })
  expect(ear.silences).toEqual(['failed', 'no-track', 'unsupported-codec'])
})

it('asks again for a source that ended', async () => {
  track(AAC)
  const { ear } = await listen()
  const old = brokers.low
  brokers = { ...brokers, low: new SoundTaps(demand) }
  old?.end()
  expect(ear.silences).toEqual(['failed'])
  clock.advance(5_000)
  await settle()
  track(AAC)
  speak(1)
  expect(ear.frames).toHaveLength(1)
})

it('starts an encoder that died again, a few times only', async () => {
  track(G711)
  const { ear } = await listen()
  for (let n = 0; n < 6; n += 1) {
    speak(1)
    encoders.made.at(-1)?.dies()
    clock.advance(6_000)
  }
  expect(encoders.made).toHaveLength(3)
  expect(ear.silences.length).toBeGreaterThan(0)
})

it('gives back a source that was prepared for a listener who left', async () => {
  const on = sounds.listen(DEVICE, 'low', new Ear())
  on.close()
  await settle()
  clock.advance(5_000)
  expect(letGo).toHaveBeenCalledWith(DEVICE, 'low')
  expect(brokers.low?.listening).toBe(0)
})

it('counts as demand while somebody listens, and is decoded only then', async () => {
  track({ kind: 'decoded' })
  expect(brokers.low?.wantsDecoded).toBe(false)
  const { on } = await listen()
  expect(brokers.low?.wantsDecoded).toBe(true)
  expect(demand).toHaveBeenCalledTimes(1)
  on.close()
  expect(brokers.low?.wantsDecoded).toBe(false)
  expect(demand).toHaveBeenCalledTimes(2)
})

it('a camera muted by the operator has no sound to ask for, and none that was held', async () => {
  track(AAC)
  speak(5)
  brokers.low?.setMuted(true)
  const { ear } = await listen()
  speak(2)
  expect(ear.frames).toHaveLength(0)
  expect(ear.silences).toEqual(['no-track'])
})

it('a source that shows pictures and names no sound has none', async () => {
  const asked = sounds.find(DEVICE, ['low', 'high'], new AbortController().signal)
  await settle()
  brokers.low?.sawPicture(0)
  brokers.low?.sawPicture(400)
  expect(brokers.low?.soundPresence).toBe('unknown')
  brokers.low?.sawPicture(500)
  expect(await asked).toBeNull()
  // Another quality may be known to have some.
  brokers.high?.setTrack(AAC)
  expect(await sounds.find(DEVICE, ['low', 'high'], new AbortController().signal)).toBe('high')
})

/** What a camera declares, as its bytes. */
const declared = (...bytes: number[]): SoundTrack =>
  soundTrackOf({
    codec: 'aac',
    sampleRate: 16_000,
    channels: 1,
    extraData: Uint8Array.from(bytes),
    decodes: true,
  })

const listenPlain = async (stream = 'low'): Promise<{ ear: Ear; on: SoundListening }> => {
  const ear = new Ear()
  const listener = { plainAac: true, onFrame: ear.onFrame, onSilence: ear.onSilence } as const
  const on = sounds.listen(DEVICE, stream, listener)
  await settle()
  return { ear, on }
}

/** What the broker decoded of 64 ms. */
function decoded(count: number): void {
  for (let n = 0; n < count; n += 1) {
    clock.advance(64)
    const data = Buffer.alloc(1_024 * 4)
    brokers.low?.push([Buffer.alloc(512, 0x55)], clock.now())
    const chunk = { data, sampleRate: 16_000, channels: 1, timestamp: clock.now() }
    brokers.low?.pushDecoded(chunk, clock.now())
  }
}

it.each([
  ['HE-AAC', [0x2c, 0x0a, 0x88, 0x00]],
  ['HE-AAC v2', [0xec, 0x0a, 0x88, 0x00]],
  ['LC with an SBR extension', [0x14, 0x08, 0x56, 0xe5, 0xa8]],
])('converts %s for a listener that takes plain AAC only', async (_name, bytes) => {
  track(declared(...bytes))
  const view = await listen()
  const call = await listenPlain()
  decoded(4)
  expect(brokers.low?.wantsDecoded).toBe(true)
  expect(encoders.made).toHaveLength(1)
  encoders.made[0]?.puts(4)
  // The view gets what the camera sends, as before.
  expect(view.ear.frames).toHaveLength(4)
  expect(view.ear.frames[0]?.config.specificConfig).toEqual(Uint8Array.from(bytes))
  expect(call.ear.frames.length).toBeGreaterThan(1)
  expect(call.ear.frames.every(({ config }) => config.codecString === 'mp4a.40.2')).toBe(true)
  call.on.close()
  expect(brokers.low?.wantsDecoded).toBe(false)
  expect(encoders.alive).toHaveLength(0)
  view.on.close()
  await settle()
  expect(brokers.low?.listening).toBe(0)
})

it('hands plain LC to such a listener as it is, and decodes nothing', async () => {
  track(declared(0x14, 0x08))
  const call = await listenPlain()
  decoded(3)
  expect(brokers.low?.wantsDecoded).toBe(false)
  expect(call.ear.frames.map(({ data }) => data)).toEqual(
    Array.from({ length: 3 }, () => Buffer.alloc(512, 0x55)),
  )
  expect(encoders.made).toHaveLength(0)
})

it('says why a listener of plain AAC hears nothing when the source cannot be decoded', async () => {
  track(
    soundTrackOf({
      codec: 'aac',
      sampleRate: 16_000,
      channels: 1,
      extraData: Uint8Array.from([0x2c, 0x0a, 0x88, 0x00]),
      decodes: false,
    }),
  )
  const view = await listen()
  const call = await listenPlain()
  speak(3, ['low'])
  expect(view.ear.frames).toHaveLength(3)
  expect(call.ear.frames).toEqual([])
  expect(call.ear.silences).toEqual(['unsupported-codec'])
})

const HE_BYTES = [0x2c, 0x0a, 0x88, 0x00]
/** The brokers stop, and others are made in their place. */
function restarts(kind: SoundTrack): void {
  const before = Object.values(brokers)
  brokers = { high: new SoundTaps(demand), low: new SoundTaps(demand) }
  track(kind)
  for (const taps of before) taps.end()
}

it('converts again after the brokers were restarted', async () => {
  const beyond = declared(...HE_BYTES)
  track(beyond)
  const call = await listenPlain()
  decoded(4)
  encoders.made[0]?.puts(4)
  const heard = call.ear.frames.length
  restarts(beyond)
  clock.advance(6_000)
  await settle()
  decoded(4)
  expect(brokers.low?.wantsDecoded).toBe(true)
  encoders.made.at(-1)?.puts(4)
  expect(call.ear.frames.length).toBeGreaterThan(heard)
})

it('leaves no listener behind on the stream the sound moved from', async () => {
  track(declared(...HE_BYTES))
  const view = await listen('high')
  await listenPlain('low')
  speak(2)
  expect(brokers.high?.listening).toBe(2)
  view.on.close()
  await settle()
  speak(2)
  expect(brokers.high?.listening).toBe(0)
  expect(brokers.low?.listening).toBe(2)
})

it.each([
  ['the source cannot be decoded', false, 'unsupported-codec'],
  ['the encoder failed', true, 'failed'],
] as const)('tells a second listener of plain AAC too when %s', async (_name, decodes, reason) => {
  track(
    soundTrackOf({
      ...{ codec: 'aac', sampleRate: 16_000, channels: 1, decodes },
      extraData: Uint8Array.from(HE_BYTES),
    }),
  )
  const first = await listenPlain()
  decoded(2)
  for (let n = 0; n < 10 && first.ear.silences.length === 0; n += 1) {
    encoders.made.at(-1)?.dies()
    await settle()
    clock.advance(1_000)
    decoded(2)
  }
  expect(first.ear.silences).toEqual([reason])
  const second = await listenPlain()
  expect(second.ear.silences).toEqual([reason])
})

it('tells whoever listens on a stream that its source is gone', async () => {
  track(AAC)
  const lost: string[] = []
  const listener = { onFrame: () => {}, onSilence: () => {} }
  sounds.listen(DEVICE, 'low', {
    ...listener,
    onLost: (detail) => void lost.push(`low: ${detail}`),
  })
  sounds.listen(DEVICE, 'high', { ...listener, onLost: () => void lost.push('high') })
  await settle()
  brokers.low?.end()
  expect(lost).toEqual(['low: the source ended'])
})
