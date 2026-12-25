/** Widgets of addons in the editor: set through their own form, and kept when nothing is known. */
import type { DashboardWidget } from '@dominevo/types/client'
import type { WidgetRegistry, WidgetSlotProps } from '@dominevo/ui-library'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addonWidget, demoAddon, listed, registryOf } from '../../__fixtures__/addon-widgets'
import { at, pos } from '../../__fixtures__/documents'
import { createFakePort } from '../../data/fake-port'
import type { DashboardsPort } from '../../data/port'
import { openAt } from '../../view/__tests__/view-host'

const page = vi.hoisted(() => ({
  registry: null as WidgetRegistry | null,
  slot: vi.fn<(props: WidgetSlotProps) => React.ReactNode>(),
  listAddons: vi.fn<() => Promise<unknown>>(),
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'alice', username: 'alice', isAdmin: true } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({ addons: { list: { query: page.listAddons } } }),
  useLiveEvent: () => undefined,
  useOptionalWidgetRegistry: () => page.registry,
  WidgetSlot: (props: WidgetSlotProps) => page.slot(props),
}))

const CLOCK = addonWidget('clock001', [], { zone: 'Europe/Rome' })

async function openEditor() {
  const port = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }] })
  await port.create({
    title: 'Our home',
    pages: [
      {
        id: 'pagehome',
        title: 'Home',
        sections: [{ id: 'kitchen1', title: 'Kitchen', widgets: [CLOCK] }],
        layouts: { desktop: { sections: [pos('kitchen1', 0, 0, 6, at('clock001', 0, 0, 3, 1))] } },
      },
    ],
  })
  const update = vi.fn<DashboardsPort['update']>(port.update)
  openAt('/dashboard/dash1?edit', { ...port, update })
  await screen.findByRole('button', { name: 'Save' })
  return async (): Promise<readonly DashboardWidget[] | undefined> => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(update).toHaveBeenCalledOnce())
    return update.mock.lastCall?.[0].content.pages[0]?.sections[0]?.widgets
  }
}

beforeEach(() => {
  page.slot.mockReset().mockReturnValue(<p>Ten past nine</p>)
  page.listAddons.mockReset().mockResolvedValue([])
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1300, 94),
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('is set through the form of its addon, and saved with the dashboard', async () => {
  const field = { type: 'text', key: 'city', label: 'City' } as const
  const configSchema = { sections: [{ id: 'main', title: 'Main', fields: [field] }] }
  page.registry = registryOf([listed({ configSchema })])
  const saved = await openEditor()
  fireEvent.click(await screen.findByRole('group', { name: 'Clock' }))
  fireEvent.click(screen.getByRole('button', { name: 'Settings of Clock' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Rome' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
  expect(await saved()).toEqual([{ ...CLOCK, config: { zone: 'Europe/Rome', city: 'Rome' } }])
})

it('stays as it was in what is saved when its addon is not installed', async () => {
  page.registry = registryOf([])
  const saved = await openEditor()
  fireEvent.click(await screen.findByRole('group', { name: 'Widget' }))
  expect(screen.queryByRole('button', { name: 'Settings of Widget' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Make a copy of Widget' }))
  const widgets = await saved()
  expect(widgets).toHaveLength(2)
  expect(widgets?.[0]).toEqual(CLOCK)
})

it('is looked for again while the hub does not list it', async () => {
  const reload = vi.fn()
  const every = vi.spyOn(globalThis, 'setInterval')
  page.registry = { ...registryOf([], 'failed'), reload }
  await openEditor()
  const run = every.mock.calls.filter(([, ms]) => ms === 30_000).map(([tick]) => tick)
  for (const tick of run) if (typeof tick === 'function') tick()
  expect(reload).toHaveBeenCalled()
})

describe('says what stops it without offering what cannot be pressed', () => {
  const withoutButton = async (line: string): Promise<void> => {
    await openEditor()
    expect(await screen.findByText(line)).toBeTruthy()
    // An inert button is still in the document: it must not be drawn at all.
    expect(screen.queryByRole('button', { name: /try again/i, hidden: true })).toBeNull()
  }

  it('when its code did not load', async () => {
    page.registry = registryOf([listed()])
    page.slot.mockImplementation(({ renderProblem }) => renderProblem?.('missing-export'))
    await withoutButton('Something went wrong here')
  })

  it('when the list was not read', async () => {
    page.registry = registryOf([], 'failed')
    await withoutButton('Not read')
  })

  it('when its addon is starting', async () => {
    page.registry = registryOf([])
    page.listAddons.mockResolvedValue([demoAddon('starting')])
    await withoutButton('Not ready yet')
  })
})
