/** The sound of a clip on the media protocol (planning#1368): AAC, and an encoder only for a listener. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fakeEncoders } from '../../camera-sound/__tests__/fixtures/fake-encoder.js'
import { fakeAllTime } from '../../media-recorded/__tests__/fixtures/recorded-rig.js'
import { ClipRig, WITH_OPUS } from './fixtures/clip-rig.js'

const STREAM = { stream: 1 } as const

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

const rigWithSound = () => {
  const encoders = fakeEncoders()
  const rig = new ClipRig('web-socket', { spawn: encoders.spawn })
  rig.provider.bytes = WITH_OPUS
  return { rig, encoders }
}

it('says that there is sound, and starts no encoder while nobody listens', async () => {
  const { rig, encoders } = rigWithSound()
  rig.openClip()
  await rig.run(600)
  expect(rig.said('opened')).toMatchObject([{ audio: true }])
  expect(rig.said('clipInfo').at(-1)).toMatchObject({ audio: true, audioReason: null })
  expect(encoders.made).toHaveLength(0)
  rig.ask({ t: 'setAudio', ...STREAM, on: true })
  await rig.run(300)
  expect(encoders.alive).toHaveLength(1)
  encoders.made[0]?.puts(8)
  await rig.run(300)
  expect(rig.said('audio').at(-1)).toMatchObject({ on: true })
  expect(rig.page.sound(1).length).toBeGreaterThan(1)
  rig.ask({ t: 'setAudio', ...STREAM, on: false })
  await rig.run(50)
  expect(encoders.alive).toHaveLength(0)
})

it('is silent at another speed and in a pause, and comes back by itself', async () => {
  const { rig, encoders } = rigWithSound()
  rig.openClip({ audio: true })
  await rig.run(400)
  expect(encoders.alive).toHaveLength(1)
  rig.ask({ t: 'setRate', ...STREAM, rate: 2 })
  await rig.run(200)
  expect(encoders.alive).toHaveLength(0)
  expect(rig.said('audio').at(-1)).toMatchObject({ on: false, reason: 'rate' })
  rig.ask({ t: 'setRate', ...STREAM, rate: 1 })
  await rig.run(200)
  expect(encoders.alive).toHaveLength(1)
  rig.ask({ t: 'pause', ...STREAM })
  await rig.run(50)
  expect(encoders.alive).toHaveLength(0)
})

it('without an ffmpeg there is a picture and no sound, by name', async () => {
  const rig = new ClipRig()
  rig.provider.bytes = WITH_OPUS
  rig.openClip({ audio: true })
  await rig.run(300)
  expect(rig.said('opened')).toMatchObject([{ audio: false }])
  expect(rig.said('clipInfo').at(-1)).toMatchObject({ audio: false, audioReason: 'failed' })
  expect(rig.said('audio').at(-1)).toMatchObject({ on: false, reason: 'failed' })
  expect(rig.shown().length).toBeGreaterThan(2)
})

it('ends with the stream', async () => {
  const { rig, encoders } = rigWithSound()
  rig.openClip({ audio: true })
  await rig.run(400)
  rig.ask({ t: 'close', stream: 1 })
  await rig.run(20)
  expect(encoders.made).toHaveLength(1)
  expect(encoders.alive).toHaveLength(0)
})
