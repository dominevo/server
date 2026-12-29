import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { labelEvery } from '../chart-uplot'
import { StateTimeline, type StateTimelineProps, stateStyle } from '../StateTimeline'

afterEach(cleanup)

const HOUR = 3_600_000
const PROPS: StateTimelineProps = {
  title: 'Front door',
  range: { from: 0, to: 2 * HOUR },
  rows: [
    {
      id: 'lock',
      label: 'Front door',
      kind: 'enum',
      states: ['locked', 'unlocked'],
      segments: [
        { from: 0, to: HOUR, state: 'locked' },
        { from: HOUR, to: 2 * HOUR, state: 'unlocked' },
      ],
    },
  ],
}

describe('the colour of a state', () => {
  const row = { kind: 'enum', states: ['locked', 'unlocked'], atRest: ['locked'] } as const
  it('recedes at rest, and is that of a device that is on otherwise', () => {
    expect(stateStyle(row, 'locked').token).toBe('surface-hover')
    expect(stateStyle(row, 'unlocked').token).toBe('primary-fill')
  })
  it('is a slot of its own when nothing is said to be at rest', () => {
    expect(stateStyle({ kind: 'enum', states: row.states }, 'locked').token).toBe('chart-series-a')
  })
})

describe('the times in each state', () => {
  it('stand under the bands', () => {
    render(<StateTimeline {...PROPS} />)
    expect(screen.getByRole('list').textContent).toContain('unlocked')
  })
  it('are only read out when hidden', () => {
    const { container } = render(<StateTimeline {...PROPS} hideTotals />)
    expect(screen.queryByRole('list')).toBeNull()
    expect(container.querySelector('p.sr-only')?.textContent).toContain('unlocked')
  })
})

it('has no head among the controls of a card, and keeps its name', () => {
  render(<StateTimeline {...PROPS} bare />)
  expect(screen.getByText('Front door').closest('.sr-only')).not.toBeNull()
})

describe('the values written beside a chart', () => {
  it('are all of them where there is room', () => expect(labelEvery(5, 200)).toBe(1))
  it('are fewer in a low one', () => {
    expect(labelEvery(6, 80)).toBeGreaterThan(1)
    expect(labelEvery(6, 40)).toBeGreaterThan(labelEvery(6, 80))
  })
})
