// @vitest-environment jsdom
/** A computed value as a tile: a number the hub worked out, and never a zero for a missing one. */
import type { ResolvedWidget } from '@dominevo/types'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { widget } from '../../dashboards/__fixtures__/documents'
import { button, open, said } from './command-screen'
import { host, resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

type ValueAnswer = Extract<ResolvedWidget, { kind: 'value' }>

const ID = 'computed1'
const value = (over: Partial<ValueAnswer> = {}): ValueAnswer => ({
  widgetId: ID,
  kind: 'value',
  value: 3,
  unit: '',
  baseUnit: '',
  decimals: 0,
  used: 18,
  total: 18,
  tone: 'normal',
  ...over,
})
const answered = (answer: ValueAnswer) => () => ({
  unchanged: false,
  revision: 'r',
  widgets: [answer],
  watch: [],
})

const LIGHTS = { op: 'count', rule: { kind: 'light', test: 'active' } }
const SUM = {
  op: 'sum',
  inputs: [
    { name: 'a', deviceId: 1, cap: 'power-meter', path: 'power' },
    { name: 'b', deviceId: 2, cap: 'power-meter', path: 'power' },
  ],
}

function show(config: Record<string, unknown> = LIGHTS): void {
  servePage([], [widget(ID, 'computed-value', [], config)])
  open()
}

const label = async (name: string): Promise<string> =>
  (await button(name)).getAttribute('aria-label') ?? ''

describe('the computed value widget', () => {
  it('says its name and the number, of how many where it counts', async () => {
    host.answers.set('deviceTiles.resolveWidgets', answered(value()))
    show()

    await waitFor(async () => expect(await label('Lights on')).toBe('Lights on, 3 of 18'))
    expect(screen.queryByText('Opens on the web page')).toBeNull()
  })

  it('writes the unit, and what it is made of under a name typed for it', async () => {
    const answer = value({ value: 1.5, unit: 'kW', decimals: 2, used: 2, total: 2 })
    host.answers.set('deviceTiles.resolveWidgets', answered(answer))
    show({ ...SUM, title: 'Ovens' })

    await waitFor(async () => expect(await label('Ovens')).toBe('Ovens, 1.50 kW, Sum of 2'))
  })

  it('says how much of the number is missing', async () => {
    const answer = value({ value: 900, unit: 'W', used: 1, total: 2 })
    host.answers.set('deviceTiles.resolveWidgets', answered(answer))
    show({ ...SUM, title: 'Ovens' })

    await waitFor(async () => expect(await label('Ovens')).toBe('Ovens, 900 W, Sum, 1 of 2'))
  })

  it('says why there is no number, and draws no zero', async () => {
    const answer = value({ value: null, used: 0, total: 2, reason: 'unread' })
    host.answers.set('deviceTiles.resolveWidgets', answered(answer))
    show({ ...SUM, title: 'Ovens' })

    await said('Not available: 2 of 2 readings cannot be read')
    expect(screen.queryByText(/^0/)).toBeNull()
  })

  it('says a read that failed was not read, and reads again at a press', async () => {
    host.answers.set('deviceTiles.resolveWidgets', () => {
      throw new Error('no answer')
    })
    show()

    await said('Could not be read')
    host.answers.set('deviceTiles.resolveWidgets', answered(value()))
    fireEvent.click(await button('Lights on'))
    await said('3 of 18')
  })
})
