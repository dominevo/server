import type { AudioConfig } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { type PictureMoment, SoundSink } from '../sound-sink'
import type { PicturePart } from '../timeline'
import { fakeScreen } from './fake-media'
import { fakeSpeaker } from './fake-speaker'

const AAC: AudioConfig = {
  codec: 'aac',
  channels: 1,
  sampleRate: 16_000,
  codecString: 'mp4a.40.2',
  specificConfig: Uint8Array.of(0x14, 0x08),
}
const FRAME_MS = 64
const STEP_MS = 20

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Two seconds of sound are here, as a hub sends them ahead in a recording. */
async function hearing(isRecorded: boolean) {
  const speaker = fakeSpeaker()
  const from: PicturePart = { feed: 1 }
  let picture: PictureMoment = { part: from, timeMs: 0, rate: 1, isRecorded }
  const events = { heard: vi.fn(), blocked: vi.fn(), late: vi.fn(), failed: vi.fn() }
  let reads = 0
  // As the clock of a browser: no two readings are the same.
  const now = (): number => performance.now() + (reads += 1) / 1_000
  const sink = new SoundSink(speaker.audio, fakeScreen().choice, () => picture, events, now)
  sink.config(from, AAC)
  for (let at = 0; at < 3_000; at += FRAME_MS) sink.frame(from, at, Uint8Array.of(0, 1))
  const runs = async (ms: number): Promise<void> => {
    for (let passed = 0; passed < ms; passed += STEP_MS) {
      picture = { ...picture, timeMs: picture.timeMs + STEP_MS }
      speaker.passes(STEP_MS)
      await vi.advanceTimersByTimeAsync(STEP_MS)
    }
  }
  const goesTo = (next: PictureMoment): void => void (picture = next)
  await runs(600)
  return { speaker, runs, goesTo, events }
}

it('is quiet at once at another place or speed, though two seconds of the old one are here', async () => {
  const { speaker, runs, goesTo, events } = await hearing(true)
  expect(speaker.hears()).not.toBeNull()
  goesTo({ part: { feed: 1 }, timeMs: 0, rate: 1, isRecorded: true })
  await runs(200)
  expect(speaker.hears()).toBeNull()
  expect(events.failed).not.toHaveBeenCalled()
})

it('is quiet back on a live picture that has no sound', async () => {
  const { speaker, runs, goesTo } = await hearing(true)
  goesTo({ part: { feed: 1 }, timeMs: 0, rate: 1 })
  await runs(200)
  expect(speaker.hears()).toBeNull()
})

it('goes on between two live streams until the sound of the new one is here', async () => {
  const { speaker, runs, goesTo } = await hearing(false)
  goesTo({ part: { feed: 2 }, timeMs: 0, rate: 1 })
  await runs(200)
  expect(speaker.hears()).not.toBeNull()
})
