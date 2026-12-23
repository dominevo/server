/**
 * A camera PINNED to a node the placement filter dropped (no usable inference
 * device) is never re-homed: it waits under a typed reason, and the warning is
 * said once per change, not on every dispatch and retry (planning#1435).
 */
import { describe, expect, it } from 'vitest'
import { PinnedNodeRefusals } from '../pinned-node-refusal.js'

const CANDIDATES = ['hub', 'agent-a']

describe('PinnedNodeRefusals', () => {
  it('names the pinned node when the filter dropped it, in the refusal vocabulary', () => {
    const r = new PinnedNodeRefusals()
    expect(r.evaluate(7, 'agent-a', CANDIDATES, ['hub'])).toEqual({
      reason: 'no-eligible-device:agent-a',
      announce: true,
    })
  })

  it('says it once per (camera, node): repeats announce nothing', () => {
    const r = new PinnedNodeRefusals()
    r.evaluate(7, 'agent-a', CANDIDATES, ['hub'])
    expect(r.evaluate(7, 'agent-a', CANDIDATES, ['hub'])).toEqual({
      reason: 'no-eligible-device:agent-a',
      announce: false,
    })
    // Another camera is a different fact.
    expect(r.evaluate(8, 'agent-a', CANDIDATES, ['hub']).announce).toBe(true)
    // The pin moving to another dropped node is a change.
    expect(r.evaluate(7, 'hub', CANDIDATES, ['agent-a']).announce).toBe(true)
  })

  it('claims nothing when the pin is usable, absent, or the filter failed open', () => {
    const r = new PinnedNodeRefusals()
    expect(r.evaluate(7, 'hub', CANDIDATES, ['hub']).reason).toBeNull()
    expect(r.evaluate(7, null, CANDIDATES, ['hub']).reason).toBeNull()
    expect(r.evaluate(7, 'gone', CANDIDATES, ['hub']).reason).toBeNull()
    // Fail-open: nothing was dropped, the attach refusal names the cause.
    expect(r.evaluate(7, 'agent-a', CANDIDATES, CANDIDATES).reason).toBeNull()
  })

  it('announces again after the refusal cleared', () => {
    const r = new PinnedNodeRefusals()
    r.evaluate(7, 'agent-a', CANDIDATES, ['hub'])
    r.evaluate(7, 'agent-a', CANDIDATES, CANDIDATES)
    expect(r.evaluate(7, 'agent-a', CANDIDATES, ['hub']).announce).toBe(true)
  })
})
