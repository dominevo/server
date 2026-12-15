/**
 * A CAMERA WHOSE `object-detection` SWITCH IS OFF GETS NO SESSION.
 *
 * `startDetection` produces nothing for a switched-off camera, but it keeps
 * the config in `activeDetections` — and `handleSessionMotion` dispatched from
 * that config without reading `pipelineEnabled`. A camera with constant motion
 * therefore opened a detection session (no-op: nothing consumes it) every
 * time, which showed in `getPipelineAssignments` and `sessionsNow` and blocked
 * the node benchmark preflight. A session serves detection only (audio has its
 * own subscription), so with the switch off there is nothing for it to serve.
 */
import { CAMERA_TRIGGER } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeHarness } from './session-dispatch-harness.js'

const CAMERA = 104
const SAID = 'session motion dropped — object detection is switched off for this camera'

describe('session dispatch honours the object-detection switch', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('opens no session while the switch is off, and says so once per transition', async () => {
    const h = makeHarness({ sources: ['onboard'], pipelineEnabled: false })
    for (let i = 0; i < 3; i++) {
      await h.controller.handleSessionMotion(CAMERA, true, undefined, 'onboard', CAMERA_TRIGGER)
    }
    expect(h.attached).toHaveLength(0)
    const said = h.lines.filter((l) => l.message === SAID)
    expect(said).toHaveLength(1)
    expect(said[0]?.tags).toMatchObject({ deviceId: CAMERA })
  })

  it('a camera whose switch is on keeps its session, and a new off is said again', async () => {
    const h = makeHarness({ sources: ['onboard'], pipelineEnabled: false })
    await h.controller.handleSessionMotion(CAMERA, true, undefined, 'onboard', CAMERA_TRIGGER)
    h.setPipelineEnabled(true)
    await h.controller.handleSessionMotion(CAMERA, true, undefined, 'onboard', CAMERA_TRIGGER)
    expect(h.attached).toHaveLength(1)
    await h.controller.stopForDevice(CAMERA)
    h.setPipelineEnabled(false)
    await h.controller.handleSessionMotion(CAMERA, true, undefined, 'onboard', CAMERA_TRIGGER)
    expect(h.attached).toHaveLength(1)
    expect(h.lines.filter((l) => l.message === SAID)).toHaveLength(2)
  })
})
