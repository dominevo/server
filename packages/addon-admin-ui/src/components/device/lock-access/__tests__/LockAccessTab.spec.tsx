/**
 * The Access tab of a lock: the users it lists, the refusal each reason shows, and the
 * PIN's way through (planning#1234).
 */
import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const NOW = Date.now()
const refetch = vi.fn(() => Promise.resolve())
const refreshUsers = vi.fn()
const setCredential = vi.fn()
const createUser = vi.fn()

let statusData: unknown

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  const noop = () => ({ mutateAsync: vi.fn(), isPending: false })
  return {
    ...actual,
    useLockCredentialsGetStatus: () => ({ status: 'success', data: statusData, refetch }),
    useLockCredentialsRefreshUsers: () => ({ mutateAsync: refreshUsers }),
    // A REAL mutation (options pass through), so the cache can be inspected.
    useLockCredentialsSetCredential: (opts?: { gcTime?: number }) =>
      useMutation({ mutationFn: (v: unknown) => setCredential(v), ...opts }),
    useLockCredentialsCreateUser: () => ({ mutateAsync: createUser }),
    useLockCredentialsRenameUser: noop,
    useLockCredentialsSetUserEnabled: noop,
    useLockCredentialsDeleteUser: noop,
    useLockCredentialsClearCredential: noop,
    usePrompt: () => vi.fn(() => Promise.resolve('Anna')),
  }
})

import { LockAccessTab } from '../LockAccessTab'

const STATUS = {
  supported: true,
  maxUsers: 10,
  refreshedAt: NOW - 3 * 60 * 60 * 1000,
  users: [
    {
      userIndex: 1,
      name: 'Anna',
      enabled: true,
      credentials: [{ kind: 'pin', index: 1 }],
      readOnly: false,
    },
    {
      userIndex: 2,
      name: 'Marco',
      enabled: false,
      credentials: [
        { kind: 'pin', index: 2 },
        { kind: 'fingerprint', index: 1 },
      ],
      readOnly: false,
    },
    { userIndex: 3, name: null, enabled: true, credentials: [], readOnly: null },
  ],
}

let client = new QueryClient()

function renderTab(): void {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <LockAccessTab deviceId={961} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  statusData = STATUS
  refetch.mockClear()
  refreshUsers.mockReset()
  setCredential.mockReset()
  createUser.mockReset()
})
afterEach(cleanup)

describe('LockAccessTab', () => {
  it('lists the users: a null name reads "User N", credentials as chips, the last read and the capacity', () => {
    renderTab()
    expect(screen.getByText('Anna')).toBeTruthy()
    expect(screen.getByText('User 3')).toBeTruthy()
    expect(screen.getAllByText('PIN').length).toBe(2)
    expect(screen.getByText('Fingerprint')).toBeTruthy()
    expect(screen.getByTestId('lock-last-read').textContent).toContain('3 of 10 users')
    expect(screen.getByTestId('lock-last-read').textContent).toContain('Last read')
  })

  it('says "Never read" when the table was never walked, and explains the empty table', () => {
    statusData = { ...STATUS, refreshedAt: null, users: [] }
    renderTab()
    expect(screen.getByTestId('lock-last-read').textContent).toContain('Never read')
    expect(screen.getByText(/have not been read yet/)).toBeTruthy()
  })

  it('reading users is the operator pressing the button, and it wakes the lock only then', async () => {
    refreshUsers.mockResolvedValue({ ok: true, status: STATUS })
    renderTab()
    expect(refreshUsers).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('lock-refresh'))
    await waitFor(() => expect(refreshUsers).toHaveBeenCalledWith({ deviceId: 961 }))
  })

  const REFUSALS: readonly [string, number | null, RegExp][] = [
    ['unsupported', null, /does not support a user table/],
    ['read-only', null, /does not let Dominevo change this user/],
    ['not-found', null, /no longer on the lock/],
    ['refresh-first', null, /has not been read yet: read users/],
    ['no-free-slot', null, /Every user slot on the lock is taken/],
    ['stale-table', null, /changed on the lock: read users again/],
    ['rejected', 133, /rejected the change \(code 133\)/],
  ]
  it.each(REFUSALS)('a %s refusal is said in words', async (reason, code, text) => {
    createUser.mockResolvedValue({ ok: false, reason, code })
    renderTab()
    fireEvent.click(screen.getByTestId('lock-add-user'))
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.getByRole('alert').textContent).toMatch(text)
    const offersRefresh = reason === 'stale-table' || reason === 'refresh-first'
    expect(screen.getAllByTestId('lock-refresh').length).toBe(1)
    // The button sits in the notice only for the refusals the operator fixes by reading again.
    expect(screen.getByRole('alert').querySelector('[data-testid="lock-refresh"]') !== null).toBe(
      offersRefresh,
    )
  })

  it('a PIN goes into the call and out of the page: no echo, no message, nothing left in the DOM', async () => {
    setCredential.mockResolvedValue({ ok: true, userIndex: 1 })
    renderTab()
    // Anna's row menu -> Set PIN
    fireEvent.click(screen.getByTitle('Actions for Anna'))
    fireEvent.click(await screen.findByText('Set PIN'))
    fireEvent.change(await screen.findByTestId('lock-pin-input'), { target: { value: '482910' } })
    fireEvent.click(screen.getByTestId('lock-pin-confirm'))
    await waitFor(() =>
      expect(setCredential).toHaveBeenCalledWith({
        deviceId: 961,
        userIndex: 1,
        kind: 'pin',
        pin: '482910',
      }),
    )
    await waitFor(() => expect(screen.queryByTestId('lock-pin-dialog')).toBeNull())
    expect(document.body.textContent).not.toContain('482910')
  })

  it('a refused PIN shows the refusal and still leaves no PIN behind', async () => {
    setCredential.mockResolvedValue({ ok: false, reason: 'rejected', code: 2 })
    renderTab()
    fireEvent.click(screen.getByTitle('Actions for Anna'))
    fireEvent.click(await screen.findByText('Set PIN'))
    fireEvent.change(await screen.findByTestId('lock-pin-input'), { target: { value: '482910' } })
    fireEvent.click(screen.getByTestId('lock-pin-confirm'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/code 2/))
    expect(document.body.textContent).not.toContain('482910')
  })

  it('the PIN is not retained as a mutation variable once the call settles', async () => {
    setCredential.mockResolvedValue({ ok: true, userIndex: 1 })
    renderTab()
    fireEvent.click(screen.getByTitle('Actions for Anna'))
    fireEvent.click(await screen.findByText('Set PIN'))
    fireEvent.change(await screen.findByTestId('lock-pin-input'), { target: { value: '482910' } })
    fireEvent.click(screen.getByTestId('lock-pin-confirm'))
    await waitFor(() => expect(setCredential).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByTestId('lock-pin-dialog')).toBeNull())
    await waitFor(() => {
      const kept = client
        .getMutationCache()
        .getAll()
        .map((m) => JSON.stringify(m.state.variables))
      expect(kept.join('')).not.toContain('482910')
    })
  })
})
