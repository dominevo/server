/** Virtual layer model: positions chosen in General, one tab per layer. */
import { describe, it, expect } from 'vitest'
import type { OsdVirtualAnchor } from '@dominevo/types'
import {
  dirtyVirtualLayers,
  droppedLayers,
  isConfiguredLayer,
  newVirtualLayer,
  setPositionTicked,
  tickedPositions,
  virtualLayerTabs,
} from '../ui/osd-page-model'

describe('virtual layer positions', () => {
  const at = (id: string, position: OsdVirtualAnchor) => ({
    id,
    enabled: true,
    source: { kind: 'static' as const, text: id },
    position,
  })

  it('a fresh layer takes the ticked position and a free id', () => {
    expect(newVirtualLayer([at('vl-2', 'top-left')], 'bottom-right')).toMatchObject({
      id: 'vl-3',
      position: 'bottom-right',
      enabled: true,
      source: { kind: 'static', text: '' },
    })
    expect(newVirtualLayer([]).position).toBe('top-left')
  })

  it('ticking adds one layer at that position; ticking it again changes nothing', () => {
    const once = setPositionTicked([], 'middle-center', true)
    expect(once).toHaveLength(1)
    expect(once[0]?.position).toBe('middle-center')
    expect(setPositionTicked(once, 'middle-center', true)).toBe(once)
  })

  it('unticking removes the layer at that position and keeps the others', () => {
    const layers = [at('a', 'top-left'), at('b', 'bottom-left')]
    expect(setPositionTicked(layers, 'top-left', false).map((l) => l.id)).toEqual(['b'])
    expect(setPositionTicked(layers, 'top-right', false)).toBe(layers)
  })

  it('lists the ticked positions in picture order, a duplicated one once', () => {
    const layers = [at('a', 'bottom-left'), at('b', 'top-left'), at('c', 'bottom-left')]
    expect(tickedPositions(layers)).toEqual(['top-left', 'bottom-left'])
  })

  it('numbers a stored duplicate position so each layer keeps its own tab', () => {
    const layers = [at('a', 'top-left'), at('b', 'top-right'), at('c', 'top-left')]
    expect(virtualLayerTabs(layers)).toEqual([
      { id: 'a', position: 'top-left', nth: 1 },
      { id: 'b', position: 'top-right', nth: 1 },
      { id: 'c', position: 'top-left', nth: 2 },
    ])
  })

  it('a fresh layer is not configured; a source, schedule or conditions make it so', () => {
    const fresh = newVirtualLayer([], 'top-left')
    expect(isConfiguredLayer(fresh)).toBe(false)
    expect(isConfiguredLayer({ ...fresh, source: { kind: 'static', text: 'x' } })).toBe(true)
    expect(isConfiguredLayer({ ...fresh, source: { kind: 'template', templateId: 't' } })).toBe(
      true,
    )
    expect(isConfiguredLayer({ ...fresh, conditions: { devices: [1] } })).toBe(true)
    expect(
      isConfiguredLayer({
        ...fresh,
        schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }], timezone: 'UTC' },
      }),
    ).toBe(true)
  })

  it('lists the layers a draft change dropped', () => {
    const layers = [at('a', 'top-left'), at('b', 'top-right')]
    expect(droppedLayers(layers, [layers[1]!]).map((l) => l.id)).toEqual(['a'])
    expect(droppedLayers(layers, layers)).toEqual([])
  })

  it('unticking a duplicated position removes every layer stored there', () => {
    const layers = [at('a', 'top-left'), at('c', 'top-left'), at('b', 'top-right')]
    expect(setPositionTicked(layers, 'top-left', false).map((l) => l.id)).toEqual(['b'])
  })
})

describe('dirtyVirtualLayers', () => {
  const a = {
    id: 'a',
    enabled: true,
    source: { kind: 'static' as const, text: 'x' },
    position: 'top-left' as const,
  }
  it('writes only changed or new layers and removes dropped ids', () => {
    const b = { ...a, id: 'b' }
    const changed = { ...a, position: 'bottom-right' as const }
    expect(dirtyVirtualLayers([a], [a])).toEqual({ upserts: [], removedIds: [] })
    expect(dirtyVirtualLayers([changed, b], [a])).toEqual({ upserts: [changed, b], removedIds: [] })
    expect(dirtyVirtualLayers([], [a])).toEqual({ upserts: [], removedIds: ['a'] })
  })
})

describe('dirtyVirtualLayers, remove then re-add', () => {
  it('writes nothing when an identical layer is removed and added back', () => {
    const layer = {
      id: 'a',
      enabled: true,
      source: { kind: 'static' as const, text: 'x' },
      position: 'top-left' as const,
    }
    const reAdded = { ...layer, source: { ...layer.source } }
    expect(dirtyVirtualLayers([reAdded], [layer])).toEqual({ upserts: [], removedIds: [] })
  })
})
