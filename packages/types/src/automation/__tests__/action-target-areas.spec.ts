/** A domain target narrowed to an area includes its descendants (planning#961). */
import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device/device-type.js'
import type { Area } from '../../entities/entities.js'
import { ActionTargetResolver } from '../action-target.js'
import { fakeRegistry, recordingLogger } from './target-fixtures.js'

const ORIGIN = { actionId: 'internal:a1', owner: 'automation-7' } as const
const AREAS: readonly Area[] = [
  { id: 'casa', name: 'Casa', parentId: null },
  { id: 'piano-terra', name: 'Piano terra', parentId: 'casa' },
  { id: 'cucina', name: 'Cucina', parentId: 'piano-terra' },
  { id: 'garage', name: 'Garage', parentId: null },
]

function setup() {
  const registry = fakeRegistry(
    [
      { id: 1, caps: ['switch'], type: DeviceType.Light, areaId: 'cucina' },
      { id: 2, caps: ['switch'], type: DeviceType.Light, areaId: 'garage' },
      { id: 3, caps: ['switch'], type: DeviceType.Light, areaId: null },
    ],
    AREAS,
  )
  const { logger, lines } = recordingLogger()
  const resolver = new ActionTargetResolver(registry.directory, logger)
  return { lines, resolver }
}

describe('domain target by area id', () => {
  it('resolves the lights in Cucina when the target names Piano terra', async () => {
    const { resolver } = setup()
    const r = await resolver.resolve(
      { kind: 'domain', deviceType: DeviceType.Light, areaId: 'piano-terra' },
      'switch.on',
      {},
      ORIGIN,
    )
    expect(r.deviceIds).toEqual([1])
  })

  it('an area id that resolves to no area selects nothing and logs', async () => {
    const { resolver, lines } = setup()
    const r = await resolver.resolve({ kind: 'domain', areaId: 'gone' }, 'switch.on', {}, ORIGIN)
    expect(r.deviceIds).toEqual([])
    expect(lines.some((l) => l.level === 'warn')).toBe(true)
  })

  it('a stored legacy roomId target selects nothing and logs, never widens', async () => {
    const { resolver, lines } = setup()
    const r = await resolver.resolve({ kind: 'domain', roomId: 'Cucina' }, 'switch.on', {}, ORIGIN)
    expect(r.deviceIds).toEqual([])
    expect(lines.some((l) => l.level === 'warn')).toBe(true)
  })
})
