/** A dashboard left open on a wall: what others do to it is seen there. */
import { EventCategory } from '@dominevo/types'
import type { DashboardContent } from '@dominevo/types/client'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportSdkConnectionState } from '../../../lib/connection-health'
import { at, pos, widget } from '../../__fixtures__/documents'
import { lampOn } from '../../__fixtures__/tiles'
import { createFakePort, type FakeDashboardsPort } from '../../data/fake-port'
import { openAt } from './view-host'
import { settlePrompt } from '../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

type Listener = (event: { readonly data: unknown }) => void
const hub = vi.hoisted(() => ({ listeners: new Map<string, Listener>() }))

vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'bob', username: 'bob', isAdmin: false } }),
}))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({
    deviceTiles: {
      getTiles: {
        query: async ({ deviceIds }: { deviceIds: number[] }) => ({
          unchanged: false,
          revision: 'r1',
          tiles: deviceIds.map((id) => lampOn(id, 'Lamp')),
        }),
      },
      listSections: {
        query: async () => ({ cameras: [], devices: [], locations: [], containers: [] }),
      },
    },
  }),
  useLiveEvent: (category: string, listener: Listener) => {
    hub.listeners.set(category, listener)
  },
}))

const HOME: DashboardContent = {
  title: 'Our home',
  pages: [
    {
      id: 'pagehome',
      title: 'Home',
      sections: [
        { id: 'kitchen1', title: 'Kitchen', widgets: [widget('tile0101', 'device-tile', [101])] },
      ],
      layouts: { desktop: { sections: [pos('kitchen1', 0, 0, 6, at('tile0101', 0, 0, 3, 1))] } },
    },
  ],
}
const SAFETY_MS = 30_000

let alice: FakeDashboardsPort
let bob: FakeDashboardsPort

const changed = (): void =>
  act(() =>
    hub.listeners.get(EventCategory.DashboardsChanged)?.({ data: { id: 'dash1', revision: 1 } }),
  )
const renameByAlice = async (title: string): Promise<void> => {
  const read = await alice.get('dash1')
  if (read.status !== 'ok') throw new Error(read.status)
  const baseRevision = read.dashboard.revision
  await alice.update({ id: 'dash1', baseRevision, content: { ...HOME, title } })
}
const heading = (name: string): Promise<HTMLElement> => screen.findByRole('heading', { name })

beforeEach(async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1300, 94),
  )
  vi.stubGlobal('fetch', () => Promise.reject(new Error('down')))
  hub.listeners.clear()
  reportSdkConnectionState('connected')
  alice = createFakePort({ caller: 'alice', people: [{ id: 'alice', admin: true }, { id: 'bob' }] })
  await alice.create(HOME)
  await alice.share({ id: 'dash1', userId: 'bob', level: 'edit' })
  bob = alice.as('bob')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  reportSdkConnectionState('connected')
})

describe('an open dashboard', () => {
  it('shows what somebody else saved, as soon as the hub says so', async () => {
    openAt('/dashboard/dash1', bob)
    await heading('Our home')
    await renameByAlice('The house')
    changed()
    expect(await heading('The house')).toBeTruthy()
  })

  it.each([
    ['deleted', () => alice.delete('dash1')],
    // The revision stays the same.
    ['no longer shared', () => alice.unshare({ id: 'dash1', userId: 'bob' })],
  ])('that is %s is not shown any more', async (_what, end) => {
    openAt('/dashboard/dash1', bob)
    await heading('Our home')
    await end()
    changed()
    expect(await screen.findByText('This dashboard is not available')).toBeTruthy()
    expect(screen.queryByText('Kitchen')).toBeNull()
  })

  it('is read again when the hub is back: what changed meanwhile told nobody', async () => {
    openAt('/dashboard/dash1', bob)
    await heading('Our home')
    act(() => reportSdkConnectionState('disconnected'))
    await renameByAlice('The house')
    act(() => reportSdkConnectionState('connected'))
    expect(await heading('The house')).toBeTruthy()
  })

  it('is read every 30 seconds, for a hint that got lost', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    openAt('/dashboard/dash1', bob)
    await heading('Our home')
    await renameByAlice('The house')
    await act(() => vi.advanceTimersByTimeAsync(SAFETY_MS))
    expect(screen.getByRole('heading', { name: 'The house' })).toBeTruthy()
  })

  it('stays as it was while a new read fails', async () => {
    const get = vi.fn(bob.get)
    openAt('/dashboard/dash1', { ...bob, get })
    await heading('Our home')
    get.mockRejectedValue(new Error('down'))
    changed()
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    expect(await heading('Our home')).toBeTruthy()
    expect(screen.queryByText('This dashboard is not available')).toBeNull()
  })
})

it('the list tells of a dashboard shared meanwhile', async () => {
  await alice.unshare({ id: 'dash1', userId: 'bob' })
  openAt('/dashboard', bob)
  await screen.findByText('No dashboards yet')
  await alice.share({ id: 'dash1', userId: 'bob', level: 'view' })
  changed()
  expect(await heading('Our home')).toBeTruthy()
})

it('an open editor keeps its draft, and is told at the save', async () => {
  openAt('/dashboard/dash1?edit', bob)
  fireEvent.click(await screen.findByRole('group', { name: 'Lamp' }))
  fireEvent.click(screen.getByRole('button', { name: 'Make a copy of Lamp' }))
  await renameByAlice('The house')
  changed()
  await act(async () => undefined)
  expect(screen.getAllByRole('group', { name: 'Lamp' })).toHaveLength(2)
  expect(screen.getByText('Edit “Our home”')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Somebody else changed this dashboard')).toBeTruthy()
  expect(screen.getAllByRole('group', { name: 'Lamp' })).toHaveLength(2)
})

it('of a person with the most dashboards, a new one says so', async () => {
  const full = { status: 'refused', code: 'invalid', message: 'one person can own 50' } as const
  const own = await alice.list()
  const mine = own.flatMap((one) =>
    Array.from({ length: 50 }, (_, i) => ({ ...one, id: `mine${i}`, ownerUserId: 'bob' })),
  )
  openAt('/dashboard/dash1', { ...bob, create: async () => full, list: async () => mine })
  fireEvent.click(await screen.findByRole('button', { name: /Our home/ }))
  fireEvent.click(await screen.findByRole('button', { name: 'New dashboard' }))
  const dialog = await screen.findByRole('dialog')
  settlePrompt()
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'One more' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
  expect(await screen.findByText(/You already have 50 dashboards/)).toBeTruthy()
})
