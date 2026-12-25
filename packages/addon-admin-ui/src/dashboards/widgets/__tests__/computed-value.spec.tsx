/** A computed value as it is drawn: a number that is missing is never 0, and a partial one says so. */
import type { ResolvedWidget } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { type AutoRead, type AutoWidgets, AutoWidgetsContext } from '../../data/auto-widgets'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { WidgetCell } from '../WidgetCell'

type ValueAnswer = Extract<ResolvedWidget, { kind: 'value' }>
const answer = (over: Partial<ValueAnswer> = {}): AutoRead => ({
  status: 'ok',
  answer: {
    kind: 'value',
    widgetId: 'value001',
    value: 1.84,
    unit: 'kW',
    baseUnit: 'W',
    decimals: 2,
    tone: 'normal',
    used: 3,
    total: 3,
    ...over,
  },
})
const input = (name: string, deviceId: number) => ({
  name,
  deviceId,
  cap: 'power-meter',
  path: 'power',
})
const INPUTS = [input('a', 1), input('b', 2), input('c', 3)]
const value = (config: object = {}): DashboardWidget =>
  widget('value001', 'computed-value', [], { op: 'sum', inputs: INPUTS, ...config })
const lights = { op: 'count', rule: { kind: 'light', test: 'active' } }

const NO_TILES: PageTiles = {
  tileOf: () => ({ status: 'pending' }),
  stale: false,
  connected: true,
  reload: vi.fn(),
  replace: vi.fn(),
  settle: vi.fn(),
}

function draw(read: AutoRead, one = value({ title: 'House power' }), stale = false) {
  const auto: AutoWidgets = {
    readOf: () => read,
    rowsOf: () => [],
    isEmpty: () => false,
    pressed: vi.fn(),
    reload: vi.fn(),
    stale,
    deviceIds: [],
  }
  const { container } = render(
    <AutoWidgetsContext.Provider value={auto}>
      <PageTilesContext.Provider value={NO_TILES}>
        <WidgetCell widget={one} size={{ w: 2, h: 1 }} />
      </PageTilesContext.Provider>
    </AutoWidgetsContext.Provider>,
  )
  return container.textContent ?? ''
}
afterEach(cleanup)

it('draws the name, the number with its unit, and what it is made of', () => {
  const text = draw(answer())
  expect(text).toContain('House power')
  expect(screen.getByText('1.84')).toBeTruthy()
  expect(screen.getByText('kW')).toBeTruthy()
  expect(screen.getByText('Sum of 3')).toBeTruthy()
})

it('without a name of its own it is called after what it is made of, once', () => {
  draw(answer(), value())
  expect(screen.getAllByText('Sum of 3')).toHaveLength(1)
})

it('takes the colour the hub gives', () => {
  draw(answer({ tone: 'danger' }))
  expect(screen.getByText('1.84').className).toContain('text-danger')
})

describe('what is missing', () => {
  it('a mean of some of them says of how many', () => {
    draw(answer({ used: 2 }), value({ op: 'mean', title: 'Bedrooms' }))
    expect(screen.getByText('Mean, 2 of 3')).toBeTruthy()
  })

  it('a sum without a member is not a number, and not 0', () => {
    const text = draw(answer({ value: null, used: 2, reason: 'unread' }))
    expect(text).toContain('Not available: 1 of 3 readings cannot be read')
    expect(text).not.toMatch(/\b0\b/)
  })

  it('a device that was removed is said, with a number and without', () => {
    const inputs = [{ ...input('a', 1), deviceId: null }, input('b', 2), input('c', 3)]
    const left = { used: 2, total: 3 }
    draw(answer({ ...left, value: null, reason: 'unread' }), value({ inputs }))
    expect(screen.getByText('Not available: a device was removed')).toBeTruthy()
    cleanup()
    draw(answer({ ...left, value: null, reason: 'unread' }), value({ inputs }), true)
    expect(screen.getByText('A device was removed · May be out of date')).toBeTruthy()
    cleanup()
    draw(answer(left), value({ op: 'mean', title: 'Bedrooms', inputs }))
    expect(screen.getByText('Mean, 2 of 3: a device was removed')).toBeTruthy()
    cleanup()
    draw(answer(left), value({ op: 'mean', title: 'Bedrooms', inputs }), true)
    expect(screen.getByText('A device was removed · May be out of date')).toBeTruthy()
  })

  it('a real 0 is a number', () => {
    draw(answer({ value: 0, decimals: 0 }))
    expect(screen.getByText('0')).toBeTruthy()
  })

  it.each([
    ['formula', 'Not available: the formula gives no number'],
    ['mixed', 'Not available: the readings do not measure the same thing'],
    ['unknown', 'Not available: it is not known what every reading measures'],
  ] as const)('%s says why', (reason, said) => {
    expect(draw(answer({ value: null, reason }))).toContain(said)
  })

  it('an older hub, a failed read and a value of another version are not a number', () => {
    expect(draw({ status: 'needs-update' })).toContain('The hub needs an update to show this')
    cleanup()
    expect(draw({ status: 'failed' })).toContain('House power')
    cleanup()
    expect(draw(answer(), value({ op: 'spread' }))).toContain('This version cannot read this rule')
  })
})

describe('how many devices a rule finds', () => {
  const counted = { value: 4, unit: '', baseUnit: '', decimals: 0, used: 11, total: 11 }

  it('is called after the rule, and says out of how many', () => {
    draw(answer(counted), value(lights))
    expect(screen.getByText('Lights on')).toBeTruthy()
    expect(screen.getByText('4')).toBeTruthy()
    expect(screen.getByText('of 11')).toBeTruthy()
  })

  it('says how many did not answer', () => {
    draw(answer({ ...counted, used: 10 }), value(lights))
    expect(screen.getByText('1 cannot be read')).toBeTruthy()
  })

  it('without a device of the kind says so beside the 0', () => {
    draw(answer({ ...counted, value: 0, used: 0, total: 0 }), value(lights))
    expect(screen.getByText('You have no device of this kind here')).toBeTruthy()
  })
})

it('says that a number could not be read again, next to what of it is missing', () => {
  draw(answer(), undefined, true)
  expect(screen.getByText('May be out of date')).toBeTruthy()
  cleanup()
  expect(draw(answer({ used: 2 }), undefined, true)).toContain('Sum, 2 of 3 · May be out of date')
})

it('says it also when there is no number', () => {
  const unread = answer({ value: null, used: 2, reason: 'unread' })
  expect(draw(unread, undefined, true)).toContain('1 of 3 cannot be read · May be out of date')
  cleanup()
  const mixed = answer({ value: null, reason: 'mixed' })
  expect(draw(mixed, undefined, true)).toContain('Not available · May be out of date')
})
