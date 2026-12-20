import type { Stay } from '@dominevo/types'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeviceStaysTable } from '../DeviceStaysTable'
import { formatStayWhen, type StayWhenPhrases } from '../stay-when'

// Noon local time, so "yesterday 22:10" and "07:40" never straddle a day by timezone.
const NOW = new Date(2026, 11, 20, 12, 0, 0).getTime()
const at = (dayOffset: number, h: number, m: number): number =>
  new Date(2026, 11, 20 + dayOffset, h, m, 0).getTime()

function stay(over: Partial<Stay>): Stay {
  return {
    startMs: at(-1, 22, 10),
    endMs: at(0, 7, 40),
    lat: 45.5,
    lon: 9.2,
    fixCount: 3,
    placeIds: [],
    addressState: 'found',
    address: { displayName: 'Via Roma 1, Milano' },
    startsBeforeWindow: false,
    endsAfterWindow: false,
    ...over,
  }
}

afterEach(cleanup)

function show(stays: readonly Stay[], truncated = false, onSelect = vi.fn()): void {
  render(
    <DeviceStaysTable
      stays={stays}
      truncated={truncated}
      selectedStartMs={null}
      onSelect={onSelect}
      now={NOW}
    />,
  )
}

describe('DeviceStaysTable', () => {
  it('found: the address and a friendly range, no Now badge', () => {
    show([stay({})])
    expect(screen.getByText('Via Roma 1, Milano')).toBeTruthy()
    expect(screen.getByText('Yesterday 22:10 – 07:40')).toBeTruthy()
    expect(screen.queryByText('Now')).toBeNull()
  })

  it('none and off: Unknown location with the coordinates beneath', () => {
    show([
      stay({ addressState: 'none', address: undefined, startMs: 1 }),
      stay({ addressState: 'off', address: undefined, startMs: 2 }),
    ])
    expect(screen.getAllByText('Unknown location')).toHaveLength(2)
    expect(screen.getAllByText('45.50000, 9.20000')).toHaveLength(2)
  })

  it('failed: Unknown location plus the failed note', () => {
    show([stay({ addressState: 'failed', address: undefined })])
    expect(screen.getByText('Unknown location')).toBeTruthy()
    expect(screen.getByText('The address could not be looked up.')).toBeTruthy()
  })

  it('pending: a lookup under way, never Unknown location', () => {
    show([stay({ addressState: 'pending', address: undefined })])
    expect(screen.getByText('Looking up the address…')).toBeTruthy()
    expect(screen.queryByText('Unknown location')).toBeNull()
    expect(screen.getByText('45.50000, 9.20000')).toBeTruthy()
  })

  it('ongoing: Since and the Now badge', () => {
    show([stay({ startMs: at(0, 8, 5), endMs: null })])
    expect(screen.getByText('Since Today 08:05')).toBeTruthy()
    expect(screen.getByText('Now')).toBeTruthy()
  })

  it('clipped to the window start: Until, no Now', () => {
    show([
      stay({
        startsBeforeWindow: true,
        startMs: at(-1, 12, 0),
        endMs: at(-1, 17, 0),
      }),
    ])
    expect(screen.getByText('Until Yesterday 17:00')).toBeTruthy()
    expect(screen.queryByText('Now')).toBeNull()
  })

  it('clipped to the window end: Since, no Now (the end is the window, not a departure)', () => {
    show([stay({ endsAfterWindow: true, endMs: NOW })])
    expect(screen.getByText('Since Yesterday 22:10')).toBeTruthy()
    expect(screen.queryByText('Now')).toBeNull()
  })

  it('truncated: says older stays may be missing; empty: the empty text', () => {
    show([stay({})], true)
    expect(screen.getByTestId('device-stays-truncated')).toBeTruthy()
    cleanup()
    show([])
    expect(screen.getByText('No stays in the last 24 hours.')).toBeTruthy()
  })

  it('a row click hands the stay out', () => {
    const onSelect = vi.fn()
    const s = stay({})
    show([s], false, onSelect)
    fireEvent.click(screen.getByText('Via Roma 1, Milano'))
    expect(onSelect).toHaveBeenCalledWith(s, 0)
  })
})

describe('formatStayWhen', () => {
  const phrases: StayWhenPhrases = {
    since: (w) => `since ${w}`,
    until: (w) => `until ${w}`,
    wholeWindow: 'all',
  }
  it('older days read as a short date, in the locale', () => {
    const out = formatStayWhen(
      stay({ startMs: at(-5, 9, 0), endMs: at(-5, 10, 0) }),
      NOW,
      'it',
      phrases,
    )
    expect(out).toMatch(/^15 dic/)
    expect(out).toContain('09:00')
  })
  it('a stay clipped on both ends fills the window', () => {
    expect(
      formatStayWhen(stay({ startsBeforeWindow: true, endsAfterWindow: true }), NOW, 'en', phrases),
    ).toBe('all')
  })
  it('speaks Italian day words', () => {
    expect(formatStayWhen(stay({}), NOW, 'it', phrases)).toMatch(/^Ieri 22:10 – 07:40$/)
  })
})
