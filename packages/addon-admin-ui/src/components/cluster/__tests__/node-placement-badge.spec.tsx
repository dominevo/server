// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

interface QueryShape {
  data: unknown
  isError: boolean
  isLoading: boolean
}
let query: QueryShape = { data: undefined, isError: false, isLoading: true }

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, usePipelineOrchestratorGetNodePlacementHealth: () => query }
})

import { NodePlacementBadge } from '../NodePlacementBadge'
import { nodePlacementBadgeView } from '../node-placement-model'

afterEach(() => cleanup())

const NOW = Date.now()
const decode = {
  kind: 'decode-failed' as const,
  since: NOW - 60_000,
  until: NOW + 240_000,
  excluded: true,
  step: 2,
  couldNotExclude: false,
  deviceIds: [11, 12],
}

describe('nodePlacementBadgeView', () => {
  it('a failed read is unknown, never healthy', () => {
    expect(nodePlacementBadgeView({ data: null, isError: false, isLoading: false }, 'a').kind).toBe(
      'unknown',
    )
    expect(
      nodePlacementBadgeView({ data: undefined, isError: true, isLoading: false }, 'a').kind,
    ).toBe('unknown')
  })

  it('an empty answer is healthy and a loading query draws nothing', () => {
    expect(nodePlacementBadgeView({ data: [], isError: false, isLoading: false }, 'a').kind).toBe(
      'hidden',
    )
    expect(
      nodePlacementBadgeView({ data: undefined, isError: false, isLoading: true }, 'a').kind,
    ).toBe('hidden')
  })

  it('lists the issues of the asked node only', () => {
    const data = [{ nodeId: 'b', issues: [decode] }]
    expect(nodePlacementBadgeView({ data, isError: false, isLoading: false }, 'a').kind).toBe(
      'hidden',
    )
    expect(nodePlacementBadgeView({ data, isError: false, isLoading: false }, 'b').kind).toBe(
      'issues',
    )
  })
})

describe('NodePlacementBadge', () => {
  it('draws nothing for a healthy node', () => {
    query = { data: [], isError: false, isLoading: false }
    render(<NodePlacementBadge nodeId="a" />)
    expect(screen.queryByTestId('placement-badge-a')).toBeNull()
  })

  it('a failed read shows the unknown badge and says so on click', () => {
    query = { data: null, isError: false, isLoading: false }
    render(<NodePlacementBadge nodeId="a" />)
    fireEvent.click(screen.getByTestId('placement-badge-a'))
    expect(screen.getByTestId('placement-unknown-body')).toBeTruthy()
  })

  it('an excluded node opens its reason, step and the cameras moved', () => {
    query = { data: [{ nodeId: 'a', issues: [decode] }], isError: false, isLoading: false }
    render(<NodePlacementBadge nodeId="a" />)
    fireEvent.click(screen.getByTestId('placement-badge-a'))
    expect(screen.getByTestId('placement-decode-failed')).toBeTruthy()
    expect(screen.getByTestId('placement-moved').textContent).toBe('#11, #12')
    expect(screen.getByText('Excluded from placement')).toBeTruthy()
  })
})
