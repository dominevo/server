import { describe, expect, it } from 'vitest'
import { eventsBandCanEverDemand } from '@dominevo/types'
import { eventsEveryDay } from '../mcp/setup-recording.js'

describe('the proposed events schedule', () => {
  it('carries a trigger, so the camera it arms can record', () => {
    const { bands } = eventsEveryDay(null)
    expect(bands).toHaveLength(1)
    expect(bands.every(eventsBandCanEverDemand)).toBe(true)
  })
})
