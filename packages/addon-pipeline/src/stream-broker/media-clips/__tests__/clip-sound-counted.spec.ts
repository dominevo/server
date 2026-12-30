/** Sound that is not sent is counted under its reason (planning#1751): a silent clip has to say why. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { fakeEncoders } from '../../camera-sound/__tests__/fixtures/fake-encoder.js'
import { fakeAllTime } from '../../media-recorded/__tests__/fixtures/recorded-rig.js'
import { ClipRig, WITH_OPUS } from './fixtures/clip-rig.js'

const STREAM = { stream: 1 } as const
const CountsSchema = z.record(z.string(), z.number())
const EndSchema = z.object({
  meta: z.object({
    clip: z.object({ sound: z.object({ came: z.number(), leftOut: CountsSchema }) }),
    sound: z.object({ sent: z.number(), leftOut: CountsSchema }).optional(),
  }),
})

beforeEach(fakeAllTime)
afterEach(() => void vi.useRealTimers())

const openWithSound = (audio: boolean, hasEncoder = true): ClipRig => {
  const rig = new ClipRig('web-socket', hasEncoder ? { spawn: fakeEncoders().spawn } : {})
  rig.provider.bytes = WITH_OPUS
  rig.openClip({ audio })
  return rig
}

const endOf = async (rig: ClipRig) => {
  rig.ask({ t: 'close', stream: 1 })
  await rig.run(20)
  return EndSchema.parse(rig.lines('media stream ended')[0]).meta
}

it('nobody listens: what came was handed over, and is counted as not listened to', async () => {
  const rig = openWithSound(false)
  await rig.run(1_000)
  const { clip } = await endOf(rig)
  expect(clip.sound.came).toBeGreaterThan(100)
  expect(clip.sound.leftOut['not-listened']).toBeGreaterThan(30)
  // The rest of the clip was here, and its moment had not come.
  expect(clip.sound.leftOut['waiting']).toBeGreaterThan(80)
})

it('another speed, and a position that is left, have names of their own', async () => {
  const rig = openWithSound(true)
  await rig.run(400)
  rig.ask({ t: 'setRate', ...STREAM, rate: 2 })
  await rig.run(600)
  rig.ask({ t: 'seek', ...STREAM, atMs: 3_000 })
  await rig.run(200)
  const { clip } = await endOf(rig)
  expect(clip.sound.leftOut['rate']).toBeGreaterThan(20)
  expect(clip.sound.leftOut['position-left']).toBeGreaterThan(20)
})

it('no encoder on this node is a reason, not a silence', async () => {
  const rig = openWithSound(true, false)
  await rig.run(600)
  const { clip } = await endOf(rig)
  expect(clip.sound.leftOut['no-encoder']).toBeGreaterThan(10)
})

it('frames whose pictures were left are counted by the stream', async () => {
  const encoders = fakeEncoders()
  const rig = new ClipRig('web-socket', { spawn: encoders.spawn })
  rig.provider.bytes = WITH_OPUS
  rig.openClip({ audio: true })
  await rig.run(600)
  // Sound of moments whose pictures are not there yet waits, and is given up with the jump.
  encoders.made[0]?.puts(200)
  await rig.run(1)
  rig.ask({ t: 'seek', ...STREAM, atMs: 3_000 })
  await rig.run(200)
  const { sound, clip } = await endOf(rig)
  const all = { ...sound?.leftOut, ...clip.sound.leftOut }
  expect(all['position-left']).toBeGreaterThan(0)
})
