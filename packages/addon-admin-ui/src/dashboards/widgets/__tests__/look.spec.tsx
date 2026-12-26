/** The look chosen for a widget: a colour at rest only, and a hidden name that is still read out. */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tilesOf } from '../../__fixtures__/addon-widgets'
import { widget } from '../../__fixtures__/documents'
import { lampOff, lampOn, lockUnknown, offline } from '../../__fixtures__/tiles'
import { PageTilesContext } from '../../data/page-tiles'
import { WidgetCell } from '../WidgetCell'

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({}),
}))

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 400, 94),
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function draw(tile: DeviceTile, look?: DashboardWidget['look']): HTMLElement {
  const one = { ...widget('tilelamp', 'device-tile', [101]), ...(look && { look }) }
  return render(
    <MemoryRouter>
      <ConfirmDialogProvider>
        <PageTilesContext.Provider value={tilesOf({ status: 'ok', tile })}>
          <WidgetCell widget={one} size={{ w: 2, h: 1 }} />
        </PageTilesContext.Provider>
      </ConfirmDialogProvider>
    </MemoryRouter>,
  ).container
}

const GREEN = { accent: 'success' } as const
const isGreen = (drawn: HTMLElement): boolean => drawn.querySelector('.bg-success-fill') !== null

it('colours the icon at rest, never one that says something', () => {
  expect(isGreen(draw(lampOff(101), GREEN))).toBe(true)
  cleanup()
  expect(isGreen(draw(lampOn(101), GREEN))).toBe(false)
  cleanup()
  expect(isGreen(draw(lockUnknown(101), GREEN))).toBe(false)
  cleanup()
  expect(isGreen(draw(offline(101), GREEN))).toBe(false)
  cleanup()
  expect(isGreen(draw({ ...lampOff(101), tone: 'danger' }, GREEN))).toBe(false)
})

describe('a device that has a colour and is not lit (planning#1639)', () => {
  const waits: DeviceTile = { ...lampOff(101), state: 'idle', tone: 'heat', lit: false }

  it('is a ring in its colour, not a grey icon', () => {
    const drawn = draw(waits)
    expect(drawn.querySelector('.ring-heat.text-heat')).not.toBeNull()
    expect(drawn.querySelector('.bg-heat-fill')).toBeNull()
  })

  it('is filled in the same colour once it works', () => {
    const drawn = draw({ ...waits, state: 'heat', lit: true })
    expect(drawn.querySelector('.bg-heat-fill')).not.toBeNull()
    expect(drawn.querySelector('.ring-heat')).toBeNull()
  })

  it('gives way to the colour chosen for the icon, as anything at rest does', () => {
    const drawn = draw(waits, GREEN)
    expect(isGreen(drawn)).toBe(true)
    expect(drawn.querySelector('.ring-heat')).toBeNull()
  })
})

it('hides the name but still reads it out', () => {
  draw(lampOn(101), { title: 'hidden' })
  expect(screen.getByText('Lamp').className).toBe('sr-only')
})

it('names a device that cannot be reached, hidden or not', () => {
  draw(offline(101), { title: 'hidden' })
  expect(screen.getByText('Fan').className).not.toContain('sr-only')
})
