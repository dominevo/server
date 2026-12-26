import { describe, expect, it } from 'vitest'
import {
  FORWARD_OBSERVATIONS_PER_NODE,
  FORWARD_OBSERVED_NODES,
  ForwardObservations,
} from '../forward-observations.js'

describe('what the forward report remembers', () => {
  it('says each node, addon and path once', () => {
    const seen = new ForwardObservations()
    expect(seen.note('a', 'recorder', 'nodes.directory')).toBe('new')
    expect(seen.note('a', 'recorder', 'nodes.directory')).toBe('seen')
    expect(seen.note('a', 'terminal', 'nodes.directory')).toBe('new')
    expect(seen.note('b', 'recorder', 'nodes.directory')).toBe('new')
  })

  it('is bounded per node, says so once, and one node does not use up another', () => {
    const seen = new ForwardObservations()
    for (let i = 0; i < FORWARD_OBSERVATIONS_PER_NODE; i++) seen.note('a', `made-up-${i}`, 'x.y')
    expect(seen.note('a', 'one-more', 'x.y')).toBe('full')
    expect(seen.note('a', 'another', 'x.y')).toBe('seen')
    expect(seen.note('b', 'recorder', 'x.y')).toBe('new')
  })

  it('is bounded in nodes', () => {
    const seen = new ForwardObservations()
    for (let i = 0; i < FORWARD_OBSERVED_NODES; i++) seen.note(`node-${i}`, 'recorder', 'x.y')
    expect(seen.note('one-more', 'recorder', 'x.y')).toBe('seen')
  })
})
