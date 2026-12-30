/** What a tile may send and says, in the states where a command or a value cannot be trusted. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FixtureScreen } from '../__fixtures__/FixtureScreen'
import { type Fixture, fixtures } from '../__fixtures__/fixtures'
import { AlarmTile } from '../AlarmTile'
import { BaseTile } from '../BaseTile'
import { BlindsTile } from '../BlindsTile'
import { CameraTile } from '../CameraTile'
import { ClimateTile } from '../ClimateTile'
import { LightsTile } from '../LightsTile'
import { mayCommand } from '../rules'
import { ScenesTile } from '../ScenesTile'
import { SliderTile } from '../SliderTile'
import type { TileStatus } from '../types'

afterEach(cleanup)

type ByKind = { [F in Fixture as F['kind']]: F }

function data<K extends Fixture['kind']>(id: string, kind: K): ByKind[K]['data'] {
  const found = fixtures('en').find((one): one is ByKind[K] => one.id === id && one.kind === kind)
  if (!found) throw new Error(`no fixture ${id}`)
  return found.data
}

describe('who may send', () => {
  it('not a tile whose last command nobody knows the end of, nor one with an old value', () => {
    expect(mayCommand({ status: 'unsure' })).toBe(false)
    expect(mayCommand({ status: 'ok', stale: true })).toBe(false)
    expect(mayCommand({ status: 'failed' })).toBe(true)
  })

  it.each([
    'running',
    'failed',
    'unsure',
    'unknown',
    'offline',
  ] as const)('no slider that is %s', (status: TileStatus) => {
    const onSet = vi.fn()
    render(<SliderTile data={{ ...data('two', 'slider'), status }} onSet={onSet} />)
    const press = screen.getByRole('button', { name: /Sofa/ })
    fireEvent.pointerDown(press, { clientX: 0, clientY: 0 })
    fireEvent.pointerMove(press, { clientX: -30, clientY: 0 })
    fireEvent.pointerUp(press)
    expect(onSet).not.toHaveBeenCalled()
  })
})

describe('trying again', () => {
  it.each(['failed', 'unsure'] as const)('asks first where the tile asks first (%s)', (status) => {
    const onRetry = vi.fn()
    const onAsk = vi.fn()
    const asking = { ...data('failed', 'base'), status, asks: true }
    render(<BaseTile data={asking} onRetry={onRetry} onAsk={onAsk} />)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onAsk.mock.calls).toEqual([[{ kind: 'press' }]])
    expect(onRetry).not.toHaveBeenCalled()
  })

  it('offers nothing to send again on an old value', () => {
    render(<BaseTile data={{ ...data('failed', 'base'), stale: true }} onRetry={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('is outside the box a screen reader adjusts, and outside the dragged box', () => {
    const slider = { ...data('two', 'slider'), status: 'failed' as const, retryLabel: 'Retry' }
    render(<SliderTile data={slider} onSet={vi.fn()} onRetry={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Retry' }).closest('[data-drag]')).toBeNull()
  })
})

describe('trouble is seen on every size', () => {
  const cases = ['running', 'failed', 'unsure'] as const
  const tiles = {
    'a cell': (status: TileStatus) => <BaseTile data={{ ...data('one-on', 'base'), status }} />,
    climate: (status: TileStatus) => <ClimateTile data={{ ...data('heat', 'climate'), status }} />,
    lights: (status: TileStatus) => <LightsTile data={{ ...data('lights', 'lights'), status }} />,
    alarm: (status: TileStatus) => <AlarmTile data={{ ...data('alarm', 'alarm'), status }} />,
    scenes: (status: TileStatus) => <ScenesTile data={{ ...data('scenes', 'scenes'), status }} />,
    blinds: (status: TileStatus) => (
      <BlindsTile data={{ ...data('blind-two', 'blinds'), status }} />
    ),
  }
  for (const [name, tile] of Object.entries(tiles)) {
    it.each(cases)(`${name}: %s`, (status) => {
      render(tile(status))
      expect(screen.getByTestId(`mark-${status}`)).toBeTruthy()
      cleanup()
      render(tile('ok'))
      expect(screen.queryByTestId(/^mark-/)).toBeNull()
    })
  }
})

describe('the words of the state reach the label', () => {
  it('of a tile with an old value', () => {
    render(<BaseTile data={{ ...data('one-on', 'base'), stale: true, statusWord: 'Old value' }} />)
    expect(screen.getByRole('button', { name: 'Sofa, 72%, Old value' })).toBeTruthy()
  })

  it('of the fixtures that are old', () => {
    render(<FixtureScreen language="en" groups={['states']} />)
    const tile = screen.getByTestId('fixture-stale-blinds')
    expect(within(tile).getByRole('button', { name: /Balcony.*not up to date/i })).toBeTruthy()
  })
})

describe('a press is 44 points where the tile cuts what hangs out', () => {
  const sizeOf = (element: HTMLElement): { width?: number; height?: number; minHeight?: number } =>
    JSON.parse(element.getAttribute('data-box') ?? '{}')

  it.each([
    ['step down', <ClimateTile key="c" data={data('heat', 'climate')} />, 'Lower the target'],
  ])('%s', (_, tile, name) => {
    render(tile)
    const box = sizeOf(screen.getByRole('button', { name }))
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
  })

  it('a scene, a player button and retry', () => {
    render(<ScenesTile data={data('scenes', 'scenes')} />)
    for (const chip of screen.getAllByRole('button')) {
      expect(sizeOf(chip).height ?? sizeOf(chip).minHeight).toBeGreaterThanOrEqual(44)
    }
    cleanup()
    render(<BaseTile data={data('failed', 'base')} onRetry={vi.fn()} />)
    expect(sizeOf(screen.getByRole('button', { name: 'Retry' })).minHeight).toBe(44)
  })
})

describe('a camera with no picture', () => {
  it('says it in the middle of the tile, and keeps the name to its chip', () => {
    render(<CameraTile data={{ ...data('camera', 'camera'), status: 'offline' }} />)
    expect(screen.getByText('Terrace')).toBeTruthy()
    expect(screen.getByTestId('camera-word').textContent).toBe('No picture')
  })
})
