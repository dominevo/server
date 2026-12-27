/** The frame of a count takes a place in the camera's one budget of training frames (planning#1650). */
import type { RetrainCountVerdict } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeAnalyticsWorld } from '../../__tests__/fake-records.js'
import { makeSilentLogger } from '../../__tests__/test-helpers.js'
import { MAX_STAGING_TRACKS_PER_DEVICE } from '../../pipeline/track-flags.js'
import { hasRoomForCountFrame } from '../count-frame-budget.js'
import { recordingFrameId, RetrainFrameStore } from '../retrain-frame-store.js'
import { jpegOf, memoryBlobs } from './retrain-fixtures.js'

const AT = 1_700_000_000_000
const report: RetrainCountVerdict = { reportId: 'r1', right: true, counted: 2, at: AT }

async function camera(staging: number) {
  const { ledgers } = await makeAnalyticsWorld()
  const frames = new RetrainFrameStore({
    frameLedger: ledgers.retrainFrames,
    storage: memoryBlobs(),
    logger: makeSilentLogger(),
    now: () => AT,
    readSource: async () => null,
  })
  const land = (epochMs: number, deviceId = 7) =>
    frames.storeRecordingStill({
      deviceId,
      epochMs,
      bytes: jpegOf(640, 360),
      countVerdicts: [report],
    })
  const room = (epochMs: number) =>
    hasRoomForCountFrame(
      { tracks: { countStaging: async () => staging }, frames },
      { deviceId: 7, epochMs },
    )
  return { frames, land, room }
}

describe('the room for the frame of a count', () => {
  it('is none when marked tracks fill the budget, as for the answer about a box', async () => {
    expect(await (await camera(MAX_STAGING_TRACKS_PER_DEVICE)).room(AT)).toBe(false)
    expect(await (await camera(MAX_STAGING_TRACKS_PER_DEVICE - 1)).room(AT)).toBe(true)
  })

  it('is used up by the frames of other counts of that camera, and a frame already there takes no more', async () => {
    const { land, room } = await camera(MAX_STAGING_TRACKS_PER_DEVICE - 1)
    await land(AT, 8)
    expect(await room(AT + 1)).toBe(true)
    await land(AT)
    expect(await room(AT + 1)).toBe(false)
    expect(await room(AT)).toBe(true)
  })

  it('comes back when the frame is complete, and is not taken twice by one a marked track holds', async () => {
    const { frames, land, room } = await camera(MAX_STAGING_TRACKS_PER_DEVICE - 1)
    await land(AT)
    await frames.setComplete(recordingFrameId(7, AT), true)
    expect(await room(AT + 1)).toBe(true)
    await land(AT + 2)
    await frames.mergeVerdictSubject(recordingFrameId(7, AT + 2), {
      trackId: 't1',
      className: 'vehicle',
      verdict: 'correct',
    })
    expect(await room(AT + 1)).toBe(true)
  })
})
