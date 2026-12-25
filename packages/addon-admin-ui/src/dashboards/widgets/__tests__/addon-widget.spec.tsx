/** A widget of an addon in its cell: drawn when it can be, else what stops it. */
import type { WidgetRegistry, WidgetSlotProps } from '@dominevo/ui-library'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addonWidget, listed, registryOf } from '../../__fixtures__/addon-widgets'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { WidgetCell } from '../WidgetCell'

const page = vi.hoisted(() => ({
  registry: null as WidgetRegistry | null,
  slot: vi.fn<(props: WidgetSlotProps) => React.ReactNode>(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useOptionalWidgetRegistry: () => page.registry,
  WidgetSlot: (props: WidgetSlotProps) => page.slot(props),
}))

const TILES: PageTiles = {
  tileOf: () => ({ status: 'pending' }),
  stale: false,
  connected: true,
  reload: () => undefined,
  replace: () => undefined,
  settle: () => undefined,
}
const SIZE = { w: 4, h: 2 }

const show = (widget = addonWidget('clock001')) =>
  render(
    <PageTilesContext.Provider value={TILES}>
      <WidgetCell widget={widget} size={SIZE} />
    </PageTilesContext.Provider>,
  )

beforeEach(() => {
  page.registry = registryOf([listed()])
  page.slot.mockReset().mockReturnValue(<p>Ten past nine</p>)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('is given its settings, its device and its size in cells', () => {
  show(addonWidget('clock001', [7], { zone: 'Europe/Rome' }))
  expect(screen.getByText('Ten past nine')).toBeTruthy()
  expect(page.slot.mock.lastCall?.[0]).toMatchObject({
    widgetId: 'demo/clock',
    host: 'dashboard',
    instanceId: 'clock001',
    config: { zone: 'Europe/Rome' },
    deviceId: 7,
    columns: 4,
    rows: 2,
  })
})

describe('built for a newer page', () => {
  it('asks for an update, says so in the log, and is not mounted', () => {
    const requires = { deviceContext: false, integrationContext: false, hostApi: 2 }
    page.registry = registryOf([listed({ requires })])
    show()
    expect(screen.getByText('Clock')).toBeTruthy()
    expect(screen.getByText('Needs an update to be shown')).toBeTruthy()
    expect(page.slot).not.toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledOnce()
    expect(vi.mocked(console.warn).mock.calls[0]?.join(' ')).toContain('demo/clock')
  })

  it('is drawn when the page has just what it asks', () => {
    const requires = { deviceContext: false, integrationContext: false, hostApi: 1 }
    page.registry = registryOf([listed({ requires })])
    show()
    expect(screen.getByText('Ten past nine')).toBeTruthy()
  })
})

describe('that cannot be drawn', () => {
  it('has its place kept when its addon is not there', () => {
    page.registry = registryOf([])
    show()
    expect(screen.getByText('Cannot be shown here')).toBeTruthy()
  })

  it('is not looked for among addons when it is of another source', () => {
    show({ ...addonWidget('clock001'), source: 'system' })
    expect(screen.getByText('Cannot be shown here')).toBeTruthy()
    expect(page.slot).not.toHaveBeenCalled()
  })

  it('is not called missing before the hub has answered', () => {
    page.registry = registryOf([], 'pending')
    show()
    expect(screen.queryByText('Cannot be shown here')).toBeNull()
  })

  it('offers to read the list again when it was not read', () => {
    const reload = vi.fn()
    page.registry = { ...registryOf([], 'failed'), reload }
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Not read, try again' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it.each([
    ['is not for dashboards', listed({ hosts: ['device-tab'] })],
    ['belongs to the sign-in page', listed({ preAuth: true })],
    [
      'needs an integration',
      listed({ requires: { deviceContext: false, integrationContext: true } }),
    ],
  ])('says so when it %s', (_why, entry) => {
    page.registry = registryOf([entry])
    show()
    expect(screen.getByText('Cannot be shown here')).toBeTruthy()
    expect(page.slot).not.toHaveBeenCalled()
  })

  it('is not mounted without the device it needs', () => {
    page.registry = registryOf([
      listed({ requires: { deviceContext: true, integrationContext: false } }),
    ])
    show()
    expect(screen.getByText('Not available')).toBeTruthy()
    expect(page.slot).not.toHaveBeenCalled()
  })
})

describe('that goes wrong', () => {
  it('shows it in its own cell and can be tried again', () => {
    page.slot.mockImplementation(() => {
      throw new Error('boom')
    })
    show()
    expect(screen.getByText('Clock')).toBeTruthy()
    page.slot.mockImplementation(() => <p>Ten past nine</p>)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Ten past nine')).toBeTruthy()
  })

  it('says it in the words of the page when its code cannot be loaded', () => {
    page.slot.mockImplementation(({ renderProblem }) => renderProblem?.('missing-export'))
    show()
    expect(screen.getByText('Something went wrong here')).toBeTruthy()
    page.slot.mockImplementation(() => <p>Ten past nine</p>)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Ten past nine')).toBeTruthy()
  })
})
