import type { Zone, ZoneRule } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { alarmZoneStateOf, warmWithin } from '../alarm-zone-state.js'
import { DeviceZoneResolver } from '../device-zone-resolver.js'

const ZONE: Zone = {
  id: 'z-1',
  name: 'Yard',
  kind: 'polygon',
  color: '#888888',
  polygon: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
  ],
}
const RULE: ZoneRule = { id: 'r-1', zoneIds: ['z-1'], mode: 'exclude', enabled: true }

describe('alarmZoneStateOf', () => {
  it('reads a slice written before the stage existed as "no alarm rules"', () => {
    expect(alarmZoneStateOf({}, undefined)).toEqual({ zones: [], rules: [] })
  })

  it('is unknown while the slice, or the zones its rules need, are not in memory', () => {
    expect(alarmZoneStateOf(undefined, [ZONE])).toBeNull()
    expect(alarmZoneStateOf({ alarm: [RULE] }, undefined)).toBeNull()
  })

  it('carries the zones and the rules once both are known', () => {
    expect(alarmZoneStateOf({ alarm: [RULE] }, [ZONE])).toEqual({ zones: [ZONE], rules: [RULE] })
  })
})

describe('DeviceZoneResolver.peek', () => {
  it('answers from memory only, and falls back to what the capability last said', async () => {
    const fetchZones = vi.fn(async () => [ZONE])
    const resolver = new DeviceZoneResolver({
      readMirror: () => undefined,
      fetchZones,
      now: () => 0,
      onMirrorDiverged: () => undefined,
      onError: () => undefined,
    })
    expect(resolver.peek(7)).toBeUndefined()
    expect(fetchZones).not.toHaveBeenCalled()
    await resolver.resolve(7)
    expect(resolver.peek(7)).toEqual([ZONE])
  })
})

describe('warmWithin', () => {
  it('gives up on a read that hangs, and never throws', async () => {
    const failed = vi.fn()
    await warmWithin(() => new Promise<never>(() => undefined), 5, failed)
    await warmWithin(() => Promise.reject(new Error('down')), 1_000, failed)
    expect(failed).toHaveBeenCalledTimes(2)
  })
})
