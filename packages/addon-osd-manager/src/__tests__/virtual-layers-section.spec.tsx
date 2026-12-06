/** @vitest-environment jsdom */
/** The virtual layers section: an unanswered query is not "no layers" (D315). */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { VirtualLayersSection } from '../components/VirtualLayersSection'
import { dirtyVirtualLayers } from '../ui/osd-page-model'

describe('VirtualLayersSection', () => {
  it('shows loading, never the empty message, while the query has not answered', () => {
    render(
      <VirtualLayersSection deviceId={1} layers={undefined} templates={[]} onChange={vi.fn()} />,
    )
    expect(screen.getByText('Loading virtual layers...')).toBeTruthy()
    expect(screen.queryByText('No virtual layers on this camera.')).toBeNull()
  })

  it('shows the empty message once the query answered with no layers', () => {
    render(<VirtualLayersSection deviceId={1} layers={[]} templates={[]} onChange={vi.fn()} />)
    expect(screen.getByText('No virtual layers on this camera.')).toBeTruthy()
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
