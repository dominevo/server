/** Small faults seen on a phone (planning#1696): a cut fill, cut names, a state that says nothing. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { text, tile as tileOf } from '../../dashboards/__fixtures__/tiles'
import { BaseTile } from '../tiles/BaseTile'
import { nameLinesIn } from '../tiles/name-lines'
import { SliderTile } from '../tiles/SliderTile'
import { ValueTile } from '../tiles/ValueTile'
import { open, said } from './command-screen'
import { resetHost } from './host-stubs/viewer-kit'
import { servePage } from './page-hub'

beforeEach(() => resetHost())
afterEach(() => cleanup())

const size = { w: 2, h: 1 }
const state = { status: 'ok', size } as const
const lines = (words: string): string | null => screen.getByText(words).getAttribute('data-lines')

describe('the fill of a level', () => {
  it('ends round, so that a level just under full does not look cut', () => {
    const data = {
      ...state,
      name: 'Lamp',
      line: '97%',
      icon: 'lightbulb',
      tone: 'accent',
      value: 97,
      min: 0,
      max: 100,
      step: 1,
      dragLine: '{value}%',
    } as const
    render(<SliderTile data={data} />)

    const fill = screen.getByTestId('tile-fill')
    const style = JSON.parse(fill.getAttribute('data-style') ?? '{}')
    expect(style).toMatchObject({
      width: '97%',
      borderRadius: 24,
      overflow: 'hidden',
    })
  })
})

describe('the name of a tile', () => {
  const look = { name: 16, under: 12, gap: 12 }

  it('has two lines while they fit the height of the tile with the line under them', () => {
    expect(nameLinesIn(size, 1, look)).toBe(2)
    expect(nameLinesIn(size, 2, look)).toBe(2)
    // The row grows no further than twice, the words do.
    expect(nameLinesIn(size, 3, look)).toBe(1)
  })

  const name = 'Window contact living room'

  it('takes two lines at 2x1, on a plain tile and on a dimmed one', () => {
    render(<BaseTile data={{ ...state, name, line: 'Closed', icon: 'x', tone: 'neutral' }} />)
    expect(lines(name)).toBe('2')
    cleanup()
    const slider = { value: 40, min: 0, max: 100, step: 1, dragLine: '{value}%' }
    render(
      <SliderTile data={{ ...state, ...slider, name, line: '40%', icon: 'x', tone: 'accent' }} />,
    )
    expect(lines(name)).toBe('2')
  })

  it('takes two lines where a state in words stands in for a number', () => {
    render(<ValueTile data={{ ...state, title: name, value: null, line: 'Open', warns: true }} />)
    expect(lines(name)).toBe('2')
    cleanup()
    render(<ValueTile data={{ ...state, title: name, value: '21°', line: 'Today' }} />)
    expect(lines(name)).toBe('1')
  })
})

describe('a name that is one word', () => {
  // A phone 360 wide broke a long one in its middle and left one letter on the second line.
  it('keeps to one line, cut at its end', () => {
    const name = 'Lampadario'
    render(<BaseTile data={{ ...state, name, line: 'Off', icon: 'lightbulb', tone: 'neutral' }} />)
    expect(lines(name)).toBe('1')
  })
})

describe('an event button', () => {
  const button = tileOf(1, {
    kind: 'event-emitter',
    role: 'event-emitter',
    state: 'listening',
    name: 'Door button',
    stateText: text('Listening'),
    value: null,
  })

  it('says no state line: the tile holds no press to tell of', async () => {
    servePage([button])
    open()

    await said('Door button')
    expect(screen.queryByText('Listening')).toBeNull()
    expect(screen.getByRole('button', { name: 'Door button' })).toBeTruthy()
  })

  it('still says why when it cannot be reached', async () => {
    servePage([{ ...button, state: 'offline', stateText: text('Offline') }])
    open()

    await said('Offline')
  })
})
