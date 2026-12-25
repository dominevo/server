/** What pressing a widget does once something else than usual was chosen for it. */
import type { DashboardWidget } from '@dominevo/types/client'
import { ConfirmDialogProvider, DeviceQuickDetailProvider } from '@dominevo/ui-library'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tilesOf } from '../../__fixtures__/addon-widgets'
import { widget } from '../../__fixtures__/documents'
import { lampOff, lampOn } from '../../__fixtures__/tiles'
import { PageTilesContext } from '../../data/page-tiles'
import { type WidgetTaps, WidgetTapsContext } from '../Tap'
import { WidgetCell } from '../WidgetCell'

const hub = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ deviceTiles: { run: { mutate: hub.run } } }),
}))

const openPage = vi.fn()
const openDevice = vi.fn()
const TITLES: Readonly<Record<string, string>> = { pagebeds: 'Bedrooms' }

interface Drawn {
  readonly mayOpenDevice?: boolean
  readonly editing?: boolean
}

function draw(tap: DashboardWidget['tap'], { mayOpenDevice = true, editing }: Drawn = {}): void {
  const taps: WidgetTaps = { pageTitle: (id) => TITLES[id], openPage, mayOpenDevice }
  const lamp = { ...widget('tilelamp', 'device-tile', [101]), ...(tap && { tap }) }
  render(
    <MemoryRouter>
      <ConfirmDialogProvider>
        <DeviceQuickDetailProvider open={openDevice}>
          <PageTilesContext.Provider value={tilesOf({ status: 'ok', tile: lampOn(101) })}>
            <WidgetTapsContext.Provider value={editing ? null : taps}>
              <WidgetCell widget={lamp} size={{ w: 2, h: 1 }} />
            </WidgetTapsContext.Provider>
          </PageTilesContext.Provider>
        </DeviceQuickDetailProvider>
      </ConfirmDialogProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 400, 94),
  )
  hub.run.mockReset().mockResolvedValue({ status: 'ok', pending: false })
  openPage.mockReset()
  openDevice.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('opens the page that was chosen, by a press on it or from the keyboard', () => {
  draw({ kind: 'page', pageId: 'pagebeds' })
  fireEvent.click(screen.getByText('Lamp'))
  fireEvent.click(screen.getByRole('button', { name: 'Open Bedrooms' }))
  expect(openPage.mock.calls).toEqual([['pagebeds'], ['pagebeds']])
})

it('leaves the controls of the widget alone', () => {
  draw({ kind: 'page', pageId: 'pagebeds' })
  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
  expect(hub.run).toHaveBeenCalledTimes(1)
  expect(openPage).not.toHaveBeenCalled()
})

it('opens the card of the device for who may see it, and says so to who may not', () => {
  draw({ kind: 'device' })
  fireEvent.click(screen.getByText('Lamp'))
  expect(openDevice).toHaveBeenCalledWith(101)
  cleanup()
  openDevice.mockReset()
  draw({ kind: 'device' }, { mayOpenDevice: false })
  fireEvent.click(screen.getByText('Lamp'))
  expect(openDevice).not.toHaveBeenCalled()
  expect(screen.getByRole('dialog').textContent).toContain('Not available')
})

it.each([
  ['nothing was chosen', undefined, {}],
  ['the choice is nothing', { kind: 'none' }, {}],
  ['the page is gone', { kind: 'page', pageId: 'pagegone' }, {}],
  ['it is being edited', { kind: 'page', pageId: 'pagebeds' }, { editing: true }],
] as const)('opens nothing when %s', (_why, tap, how) => {
  draw(tap, how)
  fireEvent.click(screen.getByText('Lamp'))
  expect(screen.queryByRole('button', { name: /^Open/ })).toBeNull()
  expect(openPage).not.toHaveBeenCalled()
})

it('a camera opens its live view only when nothing else was chosen', () => {
  const camera = { ...widget('camentry', 'camera', [101]), tap: { kind: 'none' as const } }
  const drawCamera = (one: DashboardWidget) =>
    render(
      <PageTilesContext.Provider value={tilesOf({ status: 'ok', tile: lampOff(101, 'Door') })}>
        <WidgetCell widget={one} size={{ w: 4, h: 2 }} />
      </PageTilesContext.Provider>,
    )
  drawCamera(camera)
  expect(screen.getByText('Door')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  cleanup()
  const { tap: _none, ...usual } = camera
  drawCamera(usual)
  expect(screen.getByRole('button', { name: /Door/ })).toBeTruthy()
})
