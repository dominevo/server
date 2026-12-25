/** Copying and deleting a dashboard, from the list. */
import type { DashboardContent } from '@dominevo/types/client'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakePort, type FakeDashboardsPort } from '../../data/fake-port'
import type { DashboardsPort } from '../../data/port'
import { openAt } from './view-host'

const hub = vi.hoisted(() => ({ user: { id: 'alice', username: 'alice', isAdmin: false } }))
vi.mock('../../../contexts/auth-context', () => ({ useAuth: () => ({ user: hub.user }) }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useTrpcClient: () => ({}),
  useLiveEvent: () => undefined,
}))

const empty = (title: string): DashboardContent => ({
  title,
  pages: [{ id: 'pagehome', title: 'Home', sections: [], layouts: { desktop: { sections: [] } } }],
})

/** Alice has the house and the tablet; Bob shares the usage with her to look at. */
async function home(): Promise<FakeDashboardsPort> {
  const alice = createFakePort({ caller: 'alice', people: [{ id: 'alice' }, { id: 'bob' }] })
  await alice.create(empty('House'))
  await alice.create(empty('Tablet'))
  const bob = alice.as('bob')
  await bob.create(empty('Usage'))
  await bob.share({ id: 'dash3', userId: 'alice', level: 'view' })
  return alice
}

const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const press = (name: string | RegExp): boolean => fireEvent.click(button(name))

async function openList(port: DashboardsPort): Promise<void> {
  openAt('/dashboard/dash1', port)
  fireEvent.click(await screen.findByRole('button', { name: 'House' }))
  await screen.findByRole('button', { name: 'Actions of Tablet' })
}

async function choose(dashboard: string, action: string): Promise<void> {
  press(`Actions of ${dashboard}`)
  fireEvent.click(await screen.findByRole('button', { name: action }))
}

const confirmDialog = async (title: string): Promise<HTMLElement> => {
  const dialog = (await screen.findByText(title)).closest('dialog')
  if (!dialog) throw new Error('no dialog around the question')
  return dialog
}

beforeEach(() => {
  hub.user = { id: 'alice', username: 'alice', isAdmin: false }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1300, 94),
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('a copy', () => {
  it('is in the list, marked, and the page stays on what was open', async () => {
    const port = await home()
    await openList(port)
    await choose('Tablet', 'Duplicate')
    const row = await screen.findByRole('button', { name: /^Tablet \(copy\)/ })
    expect(row.closest('li')?.hasAttribute('data-new')).toBe(true)
    expect(
      button(/^Tablet ?Personal/)
        .closest('li')
        ?.hasAttribute('data-new'),
    ).toBe(false)
    expect(screen.getByTestId('address').textContent).toBe('/dashboard/dash1')
  })

  it('is right after its original, whatever the order of the hub', async () => {
    const port = await home()
    // By title this one is between "House" and "House (copy)".
    await port.create(empty('House - garden'))
    await openList(port)
    await choose('House', 'Duplicate')
    await screen.findByRole('button', { name: 'Actions of House (copy)' })
    const order = screen
      .getAllByRole('button', { name: /^Actions of / })
      .map((actions) => actions.title)
    expect(order).toEqual([
      'Actions of House',
      'Actions of House (copy)',
      'Actions of House - garden',
      'Actions of Tablet',
      'Actions of Usage',
    ])
  })

  it('of a shared dashboard belongs to who made it', async () => {
    const port = await home()
    await openList(port)
    await choose('Usage', 'Duplicate')
    await screen.findByRole('button', { name: /^Usage \(copy\) ?Personal/ })
  })

  it('of the longest name fits the hub', async () => {
    const port = await home()
    await port.create(empty('x'.repeat(120)))
    await openList(port)
    await choose('x'.repeat(120), 'Duplicate')
    await screen.findByRole('button', { name: /^x+… \(copy\)/ })
  })

  it('that was not made says why', async () => {
    const port = await home()
    await openList({ ...port, duplicate: async () => ({ status: 'not-found' }) })
    await choose('Tablet', 'Duplicate')
    expect(await screen.findByText('The dashboard was not duplicated')).toBeTruthy()
    expect(screen.getByText('It was deleted, or it is not shared with you.')).toBeTruthy()
  })

  it('is asked for once while the hub has not answered', async () => {
    const port = await home()
    const duplicate = vi.fn<DashboardsPort['duplicate']>(() => new Promise(() => undefined))
    await openList({ ...port, duplicate })
    await choose('Tablet', 'Duplicate')
    await choose('Tablet', 'Duplicate')
    expect(duplicate).toHaveBeenCalledOnce()
  })
})

describe('deleting', () => {
  it('asks first, and does nothing when told no', async () => {
    const port = await home()
    const remove = vi.fn(port.delete)
    await openList({ ...port, delete: remove })
    await choose('Tablet', 'Delete')
    const dialog = await confirmDialog('Delete “Tablet”?')
    within(dialog).getByText(
      'Whoever uses it because you shared it loses it too. This cannot be undone.',
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText('Delete “Tablet”?')).toBeNull())
    expect(remove).not.toHaveBeenCalled()
  })

  it('takes it off the list, and the list stays open', async () => {
    await openList(await home())
    await choose('Tablet', 'Delete')
    const dialog = await confirmDialog('Delete “Tablet”?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Tablet/ })).toBeNull())
    expect(button(/^House ?Personal/)).toBeTruthy()
  })

  it('the one that is open goes to the first of the others', async () => {
    await openList(await home())
    await choose('House', 'Delete')
    const dialog = await confirmDialog('Delete “House”?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('heading', { name: 'Tablet' })).toBeTruthy()
    expect(screen.getByTestId('address').textContent).toBe('/dashboard/dash2')
  })

  it('that failed keeps the question open with the reason', async () => {
    const port = await home()
    await openList({ ...port, delete: async () => ({ status: 'refused', code: 'not-allowed' }) })
    await choose('Tablet', 'Delete')
    const dialog = await confirmDialog('Delete “Tablet”?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await within(dialog).findByText('You are not allowed to delete it.')).toBeTruthy()
    expect(button(/^Tablet ?Personal/)).toBeTruthy()
  })

  it('one that somebody deleted meanwhile is deleted', async () => {
    const port = await home()
    await openList(port)
    await port.delete('dash2')
    await choose('Tablet', 'Delete')
    const dialog = await confirmDialog('Delete “Tablet”?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Tablet/ })).toBeNull())
  })

  it('is not offered for a dashboard of somebody else', async () => {
    await openList(await home())
    press('Actions of Usage')
    expect(await screen.findByRole('button', { name: 'Duplicate' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('by an administrator says whose it is', async () => {
    const port = createFakePort({
      caller: 'alice',
      people: [{ id: 'alice', admin: true }, { id: 'bob' }],
    })
    await port.create(empty('House'))
    await port.create(empty('Tablet'))
    await port.as('bob').create(empty('Usage'))
    await openList(port)
    await choose('Usage', 'Delete')
    const dialog = await confirmDialog('Delete “Usage”?')
    expect(within(dialog).getByText(/It belongs to somebody else/)).toBeTruthy()
  })
})
