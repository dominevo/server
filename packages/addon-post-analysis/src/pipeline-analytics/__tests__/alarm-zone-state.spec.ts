import type { Zone, ZoneRule } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { alarmZoneStateOf, warmAllWithin } from '../alarm-zone-state.js'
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

describe('warmAllWithin', () => {
  it('gives ALL the cameras one bound, and names the ones that did not answer', async () => {
    const failed = vi.fn()
    const loaded: number[] = []
    const started = Date.now()
    await warmAllWithin(
      [1, 2, 3, 4],
      async (id) => {
        if (id === 2) throw new Error('down')
        if (id !== 4) return new Promise<never>(() => undefined)
        loaded.push(id)
      },
      100,
      failed,
    )
    // One after the other the two that hang would take twice the bound.
    expect(Date.now() - started).toBeLessThan(190)
    expect(loaded).toEqual([4])
    expect(failed.mock.calls.map(([id]) => id).sort()).toEqual([1, 2, 3])
  })
})
