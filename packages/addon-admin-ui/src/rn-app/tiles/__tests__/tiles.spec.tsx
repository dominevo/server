import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FixtureScreen } from '../__fixtures__/FixtureScreen'
import { type Fixture, fixtures } from '../__fixtures__/fixtures'
import { AlarmTile } from '../AlarmTile'
import { BaseTile, type BaseTileData } from '../BaseTile'
import { CameraTile, type CameraTileData } from '../CameraTile'
import { LightsTile } from '../LightsTile'
import { LockTile } from '../LockTile'
import { SliderTile, type SliderTileData } from '../SliderTile'
import { ValueTile } from '../ValueTile'

afterEach(cleanup)

type ByKind = { [F in Fixture as F['kind']]: F }

function data<K extends Fixture['kind']>(id: string, kind: K): ByKind[K]['data'] {
  const found = fixtures('en').find((one): one is ByKind[K] => one.id === id && one.kind === kind)
  if (!found) throw new Error(`no fixture ${id}`)
  return found.data
}

const slider = (patch: Partial<SliderTileData> = {}): SliderTileData => ({
  ...data('two', 'slider'),
  ...patch,
})

function renderSlider(patch: Partial<SliderTileData> = {}) {
  const calls = { onSet: vi.fn(), onPress: vi.fn(), onLongPress: vi.fn(), onAsk: vi.fn() }
  render(<SliderTile data={slider(patch)} {...calls} />)
  const press = screen.getByRole('button', { name: /Sofa/ })
  return { ...calls, press }
}

const drag = (on: HTMLElement, dx: number, dy: number): void => {
  fireEvent.pointerDown(on, { clientX: 0, clientY: 0 })
  fireEvent.pointerMove(on, { clientX: dx, clientY: dy })
}
const release = (on: HTMLElement): void => {
  fireEvent.pointerUp(on)
  fireEvent.click(on)
}

describe('a slider tile', () => {
  it('sends the value once, at the release, and a drag is not a tap', () => {
    const { press, onSet, onPress } = renderSlider()
    drag(press, -30, 0)
    expect(screen.getByText('42%')).toBeTruthy()
    expect(onSet).not.toHaveBeenCalled()
    release(press)
    expect(onSet.mock.calls).toEqual([[42]])
    expect(onPress).not.toHaveBeenCalled()
  })

  it('takes a tap as a tap and a long press as a long press, sending no value', () => {
    const { press, onSet, onPress, onLongPress } = renderSlider()
    drag(press, 2, 1)
    release(press)
    expect(onPress).toHaveBeenCalledTimes(1)
    fireEvent.contextMenu(press)
    expect(onLongPress).toHaveBeenCalledTimes(1)
    expect(onSet).not.toHaveBeenCalled()
  })

  it('sends nothing and presses nothing when the finger scrolls the page', () => {
    const { press, onSet, onPress } = renderSlider()
    drag(press, 3, 40)
    release(press)
    expect(onSet).not.toHaveBeenCalled()
    expect(onPress).not.toHaveBeenCalled()
  })

  it.each(['unknown', 'offline'] as const)('shows no level of a tile that is %s', (status) => {
    const { press, onSet, onPress } = renderSlider({ status, line: 'Reading', value: 0 })
    expect(screen.queryByTestId('tile-fill')).toBeNull()
    expect(screen.queryByText(/\d%|^0$|Off/)).toBeNull()
    drag(press, 30, 0)
    release(press)
    expect(onSet).not.toHaveBeenCalled()
    expect(onPress).not.toHaveBeenCalled()
  })

  it('cannot be dragged where the person only looks, and still opens', () => {
    const { press, onSet, onPress, onLongPress } = renderSlider({ readOnly: true })
    expect(screen.getByTestId('tile-fill')).toBeTruthy()
    drag(press, -30, 0)
    release(press)
    fireEvent.contextMenu(press)
    expect(onSet).not.toHaveBeenCalled()
    expect(onPress).not.toHaveBeenCalled()
    expect(onLongPress).toHaveBeenCalledTimes(1)
  })

  it('asks instead of acting where the tile asks first', () => {
    const { press, onSet, onPress, onAsk } = renderSlider({ asks: true })
    drag(press, -30, 0)
    fireEvent.pointerUp(press)
    fireEvent.pointerDown(press, { clientX: 0, clientY: 0 })
    release(press)
    expect(onAsk.mock.calls).toEqual([[{ kind: 'press' }]])
    expect(onSet).not.toHaveBeenCalled()
    expect(onPress).not.toHaveBeenCalled()
  })
})

describe('a tile of a device', () => {
  const lamp = (patch: Partial<BaseTileData>): BaseTileData => ({
    ...data('one-on', 'base'),
    ...patch,
  })

  it('takes no second command while one is on its way', () => {
    const onPress = vi.fn()
    render(<BaseTile data={lamp({ status: 'running', size: { w: 2, h: 1 } })} onPress={onPress} />)
    fireEvent.click(screen.getByRole('button'))
    expect(onPress).not.toHaveBeenCalled()
    expect(screen.getByRole('progressbar')).toBeTruthy()
  })

  it('offers to try again only after a command that failed', () => {
    const onRetry = vi.fn()
    const failed = data('failed', 'base')
    render(<BaseTile data={failed} onRetry={onRetry} />)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    cleanup()
    render(<BaseTile data={{ ...failed, status: 'ok' }} onRetry={onRetry} />)
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('always asks for a lock, whatever its data says', () => {
    const onAsk = vi.fn()
    render(<LockTile data={data('door', 'lock')} onAsk={onAsk} />)
    fireEvent.click(screen.getByRole('button', { name: 'Door, Closed' }))
    expect(onAsk.mock.calls).toEqual([[{ kind: 'press' }]])
  })

  it('says the name and the state in one label', () => {
    render(<BaseTile data={lamp({})} />)
    expect(screen.getByRole('button', { name: 'Sofa, 72%' })).toBeTruthy()
  })
})

describe('the alarm', () => {
  it('disables the current mode and only asks for another', () => {
    const onAsk = vi.fn()
    render(<AlarmTile data={data('alarm', 'alarm')} onAsk={onAsk} />)
    const current = screen.getByRole('button', { name: 'At home' })
    expect(current.hasAttribute('disabled')).toBe(true)
    expect(current.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(current)
    fireEvent.click(screen.getByRole('button', { name: 'Night' }))
    expect(onAsk.mock.calls).toEqual([[{ kind: 'choose', id: 'night' }]])
  })

  it('marks no mode where the state is not known', () => {
    render(<AlarmTile data={data('unknown-alarm', 'alarm')} onAsk={vi.fn()} />)
    for (const mode of screen.getAllByRole('button')) {
      expect(mode.getAttribute('aria-selected')).toBe('false')
      expect(mode.hasAttribute('disabled')).toBe(true)
    }
  })
})

describe('nothing unknown is a number or an off', () => {
  it('writes the words in the place of a reading', () => {
    render(<ValueTile data={data('unknown-value', 'value')} />)
    expect(screen.getByRole('button', { name: 'Humidity, Reading' })).toBeTruthy()
    expect(screen.queryByText('48%')).toBeNull()
  })

  it.each(['unknown-climate', 'unknown-blinds', 'unknown-lights'])('%s', (id) => {
    render(<FixtureScreen language="en" groups={['states']} />)
    const tile = screen.getByTestId(`fixture-${id}`)
    expect(within(tile).queryByText(/\d|\bOff\b|\d on/)).toBeNull()
    expect(within(tile).queryByTestId('blind-slats')).toBeNull()
  })
})

describe('the lights of a room', () => {
  it('switches one at a press', () => {
    const onToggle = vi.fn()
    render(<LightsTile data={data('lights', 'lights')} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('button', { name: 'Bookcase, Off' }))
    expect(onToggle.mock.calls).toEqual([['books']])
  })
})

describe('a camera tile', () => {
  const camera = (patch: Partial<CameraTileData>): CameraTileData => ({
    ...data('camera', 'camera'),
    ...patch,
  })
  const playing = () => screen.getByTestId('picture').getAttribute('data-playing')

  it('is a still until the person taps', () => {
    render(<CameraTile data={camera({})} />)
    expect(playing()).toBe('false')
    fireEvent.click(screen.getByRole('button'))
    expect(playing()).toBe('true')
  })

  it('never plays where the tile is only a still', () => {
    render(<CameraTile data={camera({ live: 'never' })} />)
    fireEvent.click(screen.getByRole('button'))
    expect(playing()).toBe('false')
  })

  it('asks for no picture of a camera that is not answering', () => {
    render(<CameraTile data={camera({ status: 'offline' })} />)
    expect(screen.queryByTestId('picture')).toBeNull()
  })
})

describe('the fixtures', () => {
  it.each(['en', 'it'] as const)('are plain data in %s: the same after JSON', (language) => {
    const given = fixtures(language)
    expect(JSON.parse(JSON.stringify(given))).toStrictEqual(given)
  })

  it('cover every kind, size and state', () => {
    const all = fixtures('en')
    expect(new Set(all.map((one) => one.kind)).size).toBe(11)
    const sizes = new Set(all.map(({ data: { size } }) => `${size.w}x${size.h}`))
    expect([...sizes].toSorted()).toEqual(['1x1', '2x1', '2x2', '4x1', '4x2', '4x4'])
    const statuses = new Set(all.map((one) => one.data.status))
    expect(statuses.size).toBe(6)
    expect(new Set(all.map((one) => one.id)).size).toBe(all.length)
  })
})
