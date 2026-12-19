/**
 * A birth id the tracker LOSES and re-sees (a fusion reuses the survivor id, so
 * it can drop out of the active set for a frame) is judged exactly like any
 * fresh id (D683: identity is decided late, L1 never resumes on the fly).
 *
 * Before: an id that was neither started nor rejected but had >1 recorded
 * position took a "resume" branch — logged `track resumed`, touched the media
 * bookkeeping and was NEVER offered to the gate on that frame. A track that had
 * never been born could sit un-judged for as long as it kept flapping.
 */
import type { FrameResult, IScopedLogger } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { BirthCandidates } from '../birth/birth-candidates.js'
import { BirthGate } from '../birth/birth-gate.js'
import type { BirthRoundInput } from '../birth/birth-types.js'
import { CONFIRMATION_GATE_DEFAULTS } from '../confirmation-gate-settings.js'
import { EventMediaDispatcher } from '../services/event-media-dispatcher.js'
import { TrackResidentState } from '../pipeline/track-resident-state.js'
import { FrameState } from '../frame/frame-state.js'
import type { FrameProcessorResult, TrackedDetectionOut } from '../pipeline/frame-processor.js'

const DEVICE_ID = 101
const KEY = '101:ml'

const log: IScopedLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => log,
  withTags: () => log,
}

function tracked(trackId: string): TrackedDetectionOut {
  return {
    trackId,
    className: 'person',
    confidence: 0.9,
    bbox: { x: 10, y: 10, w: 40, h: 80 },
    zones: [],
    state: 'moving',
    matchedThisFrame: true,
    settling: false,
    confirmed: true,
  }
}

function frameResult(ids: readonly string[]): FrameProcessorResult {
  return {
    deviceId: DEVICE_ID,
    timestamp: 1_000,
    frameWidth: 640,
    frameHeight: 480,
    tracked: ids.map(tracked),
    objectEvents: [],
    appearanceEvents: [],
    rawTrackedDetections: [],
    stationaryConfirmed: [],
    stationaryWoken: [],
    stationaryContinued: 0,
    riderFolds: [],
    fusions: [],
  }
}

const FRAME: FrameResult = {
  kind: 'frame',
  frameId: 'f-1',
  deviceId: DEVICE_ID,
  timestamp: 1_000,
  width: 640,
  height: 480,
  detections: [],
}

function rig(withMedia = false): {
  readonly residents: TrackResidentState
  readonly frameState: FrameState
  readonly candidates: BirthCandidates
  readonly input: (ids: readonly string[]) => BirthRoundInput
} {
  const frameState = new FrameState()
  const residents = new TrackResidentState()
  const unused = (): never => {
    throw new Error('not used by this spec')
  }
  // The gate is OFF: it confirms whatever it is offered, which makes the
  // candidates it was handed observable through `run.outcome.confirmed`.
  const resolveSettings = async () => ({ ...CONFIRMATION_GATE_DEFAULTS, enabled: false })
  const birthGate = new BirthGate({
    ctx: unused,
    frameState,
    captureScheduler: unused,
    captureCrop: () => null,
    captureDisplayCropFn: () => null,
    phantomCells: () => null,
    resolveDeviceConfirmationGateSettings: resolveSettings,
    procKey: () => KEY,
  })
  const candidates = new BirthCandidates({
    ctx: unused,
    frameState,
    residents,
    // The resume side effects run only with a media dispatcher; nothing here
    // calls into it, so the prototype stands in for one.
    eventMediaDispatcher: () => (withMedia ? Object.create(EventMediaDispatcher.prototype) : null),
    birthGate: () => birthGate,
    resolveDeviceConfirmationGateSettings: resolveSettings,
  })
  return {
    residents,
    frameState,
    candidates,
    input: (ids) => ({
      deviceId: DEVICE_ID,
      source: 'pipeline',
      key: KEY,
      log,
      frame: FRAME,
      frameHandle: undefined,
      result: frameResult(ids),
      // The id was active on an earlier frame, dropped out, and is back now.
      prevIds: new Set<string>(),
      currentTrackIds: new Set(ids),
    }),
  }
}

describe('a lost and re-seen birth id', () => {
  it('never born: is offered to the gate and judged', async () => {
    const r = rig()
    const round = await r.candidates.collectAndConfirm(r.input(['t-1']))
    expect(round.bornCandidates.map((c) => c.id)).toEqual(['t-1'])
    expect([...round.run.outcome.confirmed]).toEqual(['t-1'])
  })

  it('a deferred birth that was lost and re-seen is offered once, not twice', async () => {
    const r = rig()
    r.frameState.deferredBirths.defer(KEY, 't-1', 900)
    const round = await r.candidates.collectAndConfirm(r.input(['t-1']))
    expect(round.bornCandidates.map((c) => c.id)).toEqual(['t-1'])
  })

  it('truly started: still a continuing track after a frame without it', async () => {
    const r = rig()
    r.frameState.startedBirths.markStarted(KEY, 't-1')
    // The frame that lost it: not active now, still alive in the TrackStore.
    r.candidates.retainBirths(KEY, new Set<string>(), new Set(['t-1']))
    const round = await r.candidates.collectAndConfirm(r.input(['t-1']))
    expect(round.bornCandidates).toEqual([])
  })

  it('rejected: still rejected after a frame without it, not judged twice', async () => {
    const r = rig()
    r.frameState.suppressedBirths.reject(KEY, 't-1')
    // The retraction already took it out of the TrackStore.
    r.candidates.retainBirths(KEY, new Set<string>(), new Set<string>())
    r.frameState.suppressedBirths.revive(KEY, new Set(['t-1']))
    const round = await r.candidates.collectAndConfirm(r.input(['t-1']))
    expect(round.bornCandidates).toEqual([])
  })

  it('started is forgotten once the TrackStore no longer knows the id', async () => {
    const r = rig()
    r.frameState.startedBirths.markStarted(KEY, 't-1')
    r.candidates.retainBirths(KEY, new Set<string>(), new Set<string>())
    expect(r.frameState.startedBirths.hasStarted(KEY, 't-1')).toBe(false)
  })

  it('never judged: lost for a frame and re-seen still reaches the gate', async () => {
    const r = rig()
    r.candidates.retainBirths(KEY, new Set<string>(), new Set(['t-1']))
    const round = await r.candidates.collectAndConfirm(r.input(['t-1']))
    expect(round.bornCandidates.map((c) => c.id)).toEqual(['t-1'])
  })

  it('started and lost: resuming re-seeds the lastFrame clock and re-arms firstFrame pending', async () => {
    const r = rig(true)
    r.frameState.startedBirths.markStarted(KEY, 't-1')
    r.residents.setLastFrameAt(DEVICE_ID, 't-1', 100)
    await r.candidates.collectAndConfirm(r.input(['t-1']))
    expect(r.residents.lastFrameAt('t-1')).toBe(1_000)
    expect(r.residents.isFirstFramePending('t-1')).toBe(true)
  })

  it('rejected, lost for a frame and carried again: still rejected for every reader', async () => {
    const r = rig()
    r.frameState.suppressedBirths.reject(KEY, 't-1')
    r.candidates.retainBirths(KEY, new Set<string>(), new Set<string>())
    // The frame that carries it again (the revive runs before any reader).
    r.frameState.suppressedBirths.revive(KEY, new Set(['t-1']))
    expect(r.frameState.suppressedBirths.isRejected(KEY, 't-1')).toBe(true)
    const rejected = r.candidates.rejectedThisFrame(DEVICE_ID, KEY, log, frameResult(['t-1']))
    expect([...rejected]).toEqual(['t-1'])
  })
})
