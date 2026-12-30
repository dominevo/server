/** A widget of an addon in its cell: drawn when it can be, else what stops it. */
import type { DashboardWidget } from '@dominevo/types/client'
import type { WidgetRegistry, WidgetSlotProps } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addonWidget,
  demoAddon,
  listed,
  registryOf,
  tilesOf,
} from '../../__fixtures__/addon-widgets'
import { render } from '../../__fixtures__/in-host'
import { lampOn } from '../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../data/page-tiles'
import { WidgetCell } from '../WidgetCell'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const page = vi.hoisted(() => ({
  registry: null as WidgetRegistry | null,
  slot: vi.fn<(props: WidgetSlotProps) => React.ReactNode>(),
  listAddons: vi.fn<() => Promise<unknown>>(),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useOptionalWidgetRegistry: () => page.registry,
  useTrpcClient: () => ({ addons: { list: { query: page.listAddons } } }),
  WidgetSlot: (props: WidgetSlotProps) => page.slot(props),
}))

const SIZE = { w: 4, h: 2 }
const SEEN = tilesOf({ status: 'ok', tile: lampOn(7) })

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

const cell = (widget: DashboardWidget, tiles: PageTiles, queries: QueryClient) => (
  <QueryClientProvider client={queries}>
    <PageTilesContext.Provider value={tiles}>
      <WidgetCell widget={widget} size={SIZE} />
    </PageTilesContext.Provider>
  </QueryClientProvider>
)

/** Gives back how to draw it again with another widget or other tiles. */
function show(widget = addonWidget('clock001'), tiles = SEEN) {
  const queries = client()
  const { rerender } = render(cell(widget, tiles, queries))
  return (next: DashboardWidget, after = tiles) => rerender(cell(next, after, queries))
}

beforeEach(() => {
  page.registry = registryOf([listed()])
  page.slot.mockReset().mockReturnValue(<p>Ten past nine</p>)
  page.listAddons.mockReset().mockResolvedValue([])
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
  it('has its place kept when its addon is not there', async () => {
    page.registry = registryOf([])
    show()
    expect(screen.queryByText('Cannot be shown here')).toBeNull()
    expect(await screen.findByText('Cannot be shown here')).toBeTruthy()
  })

  it('is not called missing while its addon is starting', async () => {
    const reload = vi.fn()
    page.registry = {
      ...registryOf([listed({ widgetId: 'other/one', addonId: 'other', stableId: 'one' })]),
      reload,
    }
    page.listAddons.mockResolvedValue([demoAddon('starting')])
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Not ready yet, try again' }))
    expect(reload).toHaveBeenCalledOnce()
    expect(screen.queryByText('Cannot be shown here')).toBeNull()
  })

  it('is not available when its addon answered with other widgets', () => {
    page.registry = registryOf([listed({ widgetId: 'demo/other', stableId: 'other' })])
    show()
    expect(screen.getByText('Not available')).toBeTruthy()
  })

  it.each([
    'missing',
    'stopping',
    'stopped',
    'crashed',
    'failed',
    'refused',
    'running',
  ])('is not available when its addon is %s and lists nothing', async (state) => {
    page.registry = registryOf([])
    page.listAddons.mockResolvedValue([demoAddon(state)])
    show()
    expect(await screen.findByText('Not available')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it.each([
    'unknown',
    undefined,
  ])('is not judged when the hub says %s of its addon', async (state) => {
    const reload = vi.fn()
    page.registry = { ...registryOf([]), reload }
    page.listAddons.mockResolvedValue([demoAddon(state)])
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Not read, try again' }))
    expect(reload).toHaveBeenCalledOnce()
    await waitFor(() => expect(page.listAddons).toHaveBeenCalledTimes(2))
  })

  it('is judged on a list read after its addon was seen running', async () => {
    const reload = vi.fn()
    page.registry = { ...registryOf([]), listReadAt: 1, reload }
    page.listAddons.mockResolvedValue([demoAddon('running')])
    const drawAgain = show()
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(screen.queryByText('Not available')).toBeNull()
    page.registry = registryOf([])
    drawAgain(addonWidget('clock001'))
    expect(await screen.findByText('Not available')).toBeTruthy()
  })

  it('offers to read again when the hub does not say which addons there are', async () => {
    page.registry = registryOf([])
    page.listAddons.mockRejectedValueOnce(new Error('no answer'))
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Not read, try again' }))
    expect(await screen.findByText('Cannot be shown here')).toBeTruthy()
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

describe('of a device', () => {
  const ofDevice = addonWidget('clock001', [7])

  it.each([
    true,
    false,
  ])('is not mounted when it is not for this person (needs it: %s)', (needs) => {
    page.registry = registryOf([
      listed({ requires: { deviceContext: needs, integrationContext: false } }),
    ])
    show(ofDevice, tilesOf({ status: 'gone' }))
    expect(screen.getByText('Not available')).toBeTruthy()
    expect(page.slot).not.toHaveBeenCalled()
  })

  it('claims nothing before the hub answered, and offers to read again when it did not', () => {
    const drawAgain = show(ofDevice, tilesOf({ status: 'pending' }))
    expect(screen.queryByText('Not available')).toBeNull()
    expect(page.slot).not.toHaveBeenCalled()
    const reload = vi.fn()
    drawAgain(ofDevice, tilesOf({ status: 'failed' }, reload))
    fireEvent.click(screen.getByRole('button', { name: 'Not read, try again' }))
    expect(reload).toHaveBeenCalledOnce()
    drawAgain(ofDevice, SEEN)
    expect(screen.getByText('Ten past nine')).toBeTruthy()
  })
})

describe('that goes wrong', () => {
  const before = addonWidget('clock001', [7])

  it.each([
    ['its settings change', addonWidget('clock001', [7], { zone: 'Europe/Rome' }), SEEN],
    ['its device changes', before, tilesOf({ status: 'ok', tile: lampOn(7) })],
  ])('is tried again by itself when %s', (_what, next, after) => {
    page.slot.mockImplementation(() => {
      throw new Error('boom')
    })
    const drawAgain = show(before)
    page.slot.mockImplementation(() => <p>Ten past nine</p>)
    drawAgain(before)
    expect(screen.getByText('Something went wrong here')).toBeTruthy()
    drawAgain(next, after)
    expect(screen.getByText('Ten past nine')).toBeTruthy()
  })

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

describe('the name and the icon a person gave it', () => {
  const named = addonWidget('clock001', [], { title: 'Rome' })

  it('are drawn over what the addon draws', () => {
    show()
    expect(screen.queryByText('Clock')).toBeNull()
    cleanup()
    show(named)
    expect(screen.getByText('Rome')).toBeTruthy()
    expect(screen.getByText('Ten past nine')).toBeTruthy()
  })

  it('leave a name the addon asks for itself to its widget', () => {
    const title = { type: 'text', key: 'title', label: 'Title' } as const
    const group = { type: 'group', key: 'all', label: 'All', fields: [title] } as const
    const configSchema = { sections: [{ id: 'main', title: 'Main', fields: [group] }] }
    page.registry = registryOf([Object.assign(listed(), { configSchema })])
    show(named)
    expect(screen.queryByText('Rome')).toBeNull()
  })
})
