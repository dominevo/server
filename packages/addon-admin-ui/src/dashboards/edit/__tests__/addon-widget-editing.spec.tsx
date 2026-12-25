/** Widgets of addons in the editor: set through their own form, and kept when nothing is known. */
import type { DashboardWidget } from '@dominevo/types/client'
import type { WidgetRegistry } from '@dominevo/ui-library'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addonWidget, listed, registryOf } from '../../__fixtures__/addon-widgets'
import { at, pos } from '../../__fixtures__/documents'
import { createFakePort } from '../../data/fake-port'
import type { DashboardsPort } from '../../data/port'
import { openAt } from '../../view/__tests__/view-host'

const page = vi.hoisted(() => ({ registry: null as WidgetRegistry | null }))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'alice', username: 'alice', isAdmin: true } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({}),
  useLiveEvent: () => undefined,
  useOptionalWidgetRegistry: () => page.registry,
  WidgetSlot: () => <p>Ten past nine</p>,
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
