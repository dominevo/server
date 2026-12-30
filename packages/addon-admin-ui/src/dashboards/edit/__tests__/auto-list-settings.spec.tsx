/** Writing an automatic list: what it finds is seen before it is kept, and only admins say what. */

import { ConfirmDialogProvider } from '@dominevo/ui-library'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { widget } from '../../__fixtures__/documents'
import { render } from '../../__fixtures__/in-host'
import { lampOn } from '../../__fixtures__/tiles'
import { START_LIST } from '../auto-draft'
import { type WidgetChange, WidgetSettings, type WidgetSettingsProps } from '../WidgetSettings'

vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }))

const hub = vi.hoisted(() => ({ resolve: vi.fn(), getTiles: vi.fn() }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: { resolveWidgets: { query: hub.resolve }, getTiles: { query: hub.getTiles } },
  }),
  useLiveEvent: () => undefined,
  useDeviceManagerListAreas: () => ({
    isError: false,
    data: [
      { id: 'hall', name: 'Hall', type: 'room', parentId: null },
      { id: 'cellar', name: 'Cellar', type: 'room', parentId: null },
    ],
  }),
}))

interface Asked {
  readonly items: readonly { widgetId: string; config: Record<string, unknown> }[]
}
const lastRule = (): unknown => hub.resolve.mock.lastCall?.[0].items[0].config.rule

beforeEach(() => {
  hub.resolve.mockReset().mockImplementation(async ({ items }: Asked) => ({
    unchanged: false,
    revision: JSON.stringify(items),
    widgets: items.map(({ widgetId }) => ({
      kind: 'list',
      widgetId,
      rows: [101, 102, 103, 104].map((deviceId) => ({ deviceId, room: 'Hall', value: null })),
      unit: '',
      decimals: null,
      matched: 4,
      checked: 11,
      unread: 0,
    })),
    watch: [],
  }))
  hub.getTiles.mockReset().mockImplementation(async ({ deviceIds }: { deviceIds: number[] }) => ({
    unchanged: false,
    revision: 'r1',
    tiles: deviceIds.map((id) => lampOn(id, `Lamp ${id}`)),
  }))
})
afterEach(cleanup)

function open(over: Partial<WidgetSettingsProps> = {}, isAdmin = true) {
  const onDone = vi.fn<(change: WidgetChange) => void>()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ConfirmDialogProvider>
        <MemoryRouter>
          <WidgetSettings
            widget={widget('list0001', 'auto-list', [], START_LIST)}
            name="Automatic list"
            ownName="Automatic list"
            pages={[]}
            size={{ w: 4, h: 6 }}
            columns={12}
            editing={{ callerId: 'alice', dashboardId: 'dash1', isAdmin, breakpoint: 'desktop' }}
            onDone={onDone}
            onClose={() => undefined}
            {...over}
          />
        </MemoryRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>,
  )
  return onDone
}
const done = (): void => void fireEvent.click(screen.getByRole('button', { name: 'Done' }))
const choose = (name: string, choice: string): void => {
  fireEvent.click(screen.getByRole('combobox', { name }))
  fireEvent.click(screen.getByRole('option', { name: choice }))
}

it('shows what it finds now, without a button that acts, and asks again for another rule', async () => {
  open()
  expect(await screen.findByText('Now it finds 4 of 11')).toBeTruthy()
  expect(await screen.findByText('Lamp 101')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Turn off/ })).toBeNull()
  choose('What to look for', 'Doors and windows')
  await waitFor(() => expect(lastRule()).toEqual({ kind: 'contact', test: 'active' }))
})

it('a new one starts at the size of what it finds; one on the page keeps its own', async () => {
  const isNew = open({ isNew: true })
  await screen.findByText('Now it finds 4 of 11')
  done()
  expect(isNew.mock.lastCall?.[0].size).toEqual({ w: 4, h: 3 })
  cleanup()
  const old = open()
  await screen.findByText('Now it finds 4 of 11')
  done()
  expect(old.mock.lastCall?.[0].size).toEqual({ w: 4, h: 6 })
})

it('is not kept, and not asked, while no room is chosen; the fields stay', async () => {
  const onDone = open()
  await screen.findByText('Now it finds 4 of 11')
  fireEvent.click(screen.getByText('Only in'))
  expect(screen.getByText('Choose at least one room')).toBeTruthy()
  expect(screen.getByRole('combobox', { name: 'What to look for' })).toBeTruthy()
  done()
  expect(onDone).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Whole house'))
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual(START_LIST)
})

it('who is no admin sees what it looks for and cannot change it, but can change the rest', async () => {
  const onDone = open({}, false)
  expect(await screen.findByText('Lights on')).toBeTruthy()
  expect(screen.queryByRole('combobox', { name: 'What to look for' })).toBeNull()
  choose('Order', 'By name')
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual({ ...START_LIST, sort: 'name' })
})

it('an older hub is said, and a rule of another version stays as it is', async () => {
  hub.resolve.mockRejectedValue(
    new Error('No procedure found on path "deviceTiles.resolveWidgets"'),
  )
  open()
  expect(await screen.findByText('The hub needs an update to show this')).toBeTruthy()
  cleanup()
  const config = { rule: { kind: 'weather', test: 'rain' } }
  const onDone = open({ widget: widget('list0001', 'auto-list', [], config) })
  expect(screen.getByText('This version cannot read this rule')).toBeTruthy()
  done()
  expect(onDone.mock.lastCall?.[0].config).toEqual(config)
})
