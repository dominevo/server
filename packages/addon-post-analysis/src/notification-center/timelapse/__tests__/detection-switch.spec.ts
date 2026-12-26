/** Whether a person switched off what a timelapse counts (planning#1627). */
import { describe, expect, it } from 'vitest'
import { detectionOff } from '../detection-switch.js'

const unread = [{ stage: 'switches', reason: 'timeout', elapsedMs: 1 }] as const

describe('detection of a camera', () => {
  it('is off when a person switched it off, or the stream it looks at, or the saving of what it sees', () => {
    expect(detectionOff({ switchedOff: ['object-detection'], degraded: [] })).toBe(true)
    expect(detectionOff({ switchedOff: ['event-saving'], degraded: [] })).toBe(true)
    expect(detectionOff({ switchedOff: ['stream-broker'], degraded: [...unread] })).toBe(true)
  })

  it('is on with other switches off', () => {
    expect(detectionOff({ switchedOff: ['recording'], degraded: [] })).toBe(false)
  })

  it('is not known when the switches were not read whole', () => {
    expect(detectionOff({ switchedOff: [], degraded: [...unread] })).toBeNull()
  })
})
