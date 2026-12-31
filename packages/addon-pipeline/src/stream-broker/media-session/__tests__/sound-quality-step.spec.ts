/** Sound over a step of "Automatic" to a heavy quality (planning#1368). */
import { describe, expect, it } from 'vitest'
import { autoRig } from './fixtures/auto-rig.js'
import type { PathShape } from './fixtures/carrier-models.js'
import type { CarrierName } from './fixtures/session-rig.js'
import type { CameraShape } from './fixtures/synthetic-camera.js'
import { SOUND_FRAME_MS, SyntheticSound } from './fixtures/synthetic-sound.js'

const BOTH: readonly CarrierName[] = ['web-socket', 'data-channel']

/** A keyframe every 4 s: the step waits for one, so it is far from the start of its source. */
const heavy = (keyframeBytes: number): CameraShape => ({
  ...{ gop: 100, pictureBytes: 4_000, keyframeBytes },
})

/**
 * The second link gets slower after it was measured: a keyframe that was not too heavy for what it
 * proved stands the picture still.
 */
const CASES = [
  ['a first keyframe that drains in time', 6_000_000, 500_000, 6_000_000],
  ['a first keyframe that stands the picture still', 4_000_000, 480_000, 1_600_000],
] as const

describe.each(BOTH)('a step up to a heavy quality over a %s', (carrier) => {
  it.each(CASES)('costs no sound: %s', async (_what, bitsPerSecond, keyframeBytes, then) => {
    const path = { bitsPerSecond: Number(bitsPerSecond), roundTripMs: 60 } satisfies PathShape
    const run = autoRig(
      carrier,
      path,
      (steps) => {
        const shape = steps.shapeOf
        steps.shapeOf = (step) => (step === 'high' ? heavy(keyframeBytes) : shape(step))
        steps.kbpsOf = (step) => (step === 'high' ? 1_800 : step === 'mid' ? null : 700)
      },
      (clock) => new SyntheticSound(clock),
    )
    await run.rig.run(1_500)
    path.bitsPerSecond = then
    await run.rig.run(18_500)
    expect(run.served().map(({ step }) => step)).toContain('high')
    expect(run.rig.lines('media stream stood still').length > 0).toBe(then < bitsPerSecond)
    // Each frame says its number: a run that shows a moment again moves the times, and loses none.
    const numbers = run.rig.page
      .sound(1)
      .filter(({ header }) => header.kind === 'audio-frame')
      .map(({ payload }) => payload[0] ?? 0)
    const missing = numbers.slice(1).map((number, at) => (number - numbers[at]! - 1 + 256) % 256)
    expect(missing.filter((frames) => frames > 0)).toEqual([])
    expect(numbers.length).toBeGreaterThan(20_000 / SOUND_FRAME_MS - 10)
    run.rig.page.say({ t: 'close', stream: 1 })
    await run.rig.run(500)
    const [ended] = run.rig.lines('media stream ended')
    expect(ended?.meta['sound']).toMatchObject({ shed: 0 })

    // The run that waited for its keyframe names the moment at which that is shown.
    const [before, waited] = run.rig.said('run').map(({ atMs, ptsBase }) => (atMs ?? 0) - ptsBase)
    expect(Math.abs((waited ?? 0) - (before ?? 0))).toBeLessThan(200)
  })
})
