// @vitest-environment jsdom
/**
 * Login sessions on Identity → Tokens & sessions. The caller's own current
 * session is marked, has no Sign out and can never be selected for a bulk
 * sign-out — not one by one, not through "Select all shown".
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface Session {
  id: string
  userId: string
  method: string
  refreshable: boolean
  createdAt: number
  lastUsedAt: number | null
  lastUsedFrom?: string | null
  lastUsedClient?: string | null
  useCount?: number
  expiresAt: number
  client: string | null
  ip: string | null
  current: boolean
}

const NOW = Date.now()
const revokeMutate = vi.fn()
const bulkMutate = vi.fn()
let promptAnswer: string | null = null
let sessions: Session[] = []
const denyMutate = vi.fn()
let pendingTerminals: {
  requestId: string
  ip: string | null
  client: string | null
  createdAt: number
  expiresAt: number
}[] = []

let isAdmin = true
const auditQueries: { credentialId?: string; limit?: number }[] = []
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u-root', username: 'root', isAdmin, scopes: [] } }),
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useConfirm: () => async () => true,
  usePrompt: () => async () => promptAnswer,
  useUserManagementListUsers: () => ({
    data: [
      { id: 'u-root', username: 'root' },
      { id: 'u-alice', username: 'alice' },
    ],
  }),
  trpc: {
    useUtils: () => ({
      auth: { listSessions: { invalidate: vi.fn() }, cliLoginPending: { invalidate: vi.fn() } },
    }),
    auth: {
      listAuthAudit: {
        useQuery: (input: { credentialId?: string; limit?: number }) => {
          auditQueries.push(input)
          return {
            data: [
              {
                id: 'a1',
                at: NOW - 500,
                action: 'credential-used',
                ip: '203.0.113.9',
                credentialId: input.credentialId,
                detail: { client: 'Safari', requests: 4 },
              },
            ],
            isLoading: false,
            isError: false,
          }
        },
      },
      cliLoginPending: { useQuery: () => ({ data: pendingTerminals }) },
      cliLoginDeny: { useMutation: () => ({ mutate: denyMutate, isPending: false }) },
      listSessions: {
        useQuery: () => ({ data: sessions, isLoading: false, isError: false }),
      },
      revokeSessions: {
        useMutation: () => ({
          mutate: revokeMutate,
          isPending: false,
          variables: undefined,
        }),
      },
      revokeCredentials: {
        useMutation: () => ({
          mutateAsync: async (input: { ids: string[] }) => {
            bulkMutate(input)
            return { revoked: input.ids, skipped: [] }
          },
          isPending: false,
        }),
      },
    },
  },
}))

import { LoginSessionsSection } from '../LoginSessionsSection'

function session(over: Partial<Session> & { id: string }): Session {
  return {
    userId: 'u-root',
    method: 'password',
    refreshable: true,
    createdAt: NOW - 60_000,
    lastUsedAt: NOW - 1000,
    expiresAt: NOW + 3_600_000,
    client:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
    ip: '192.168.1.20',
    current: false,
    ...over,
  }
}

beforeEach(() => {
  pendingTerminals = []
  denyMutate.mockClear()
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
  revokeMutate.mockReset()
  bulkMutate.mockReset()
  promptAnswer = null
  sessions = []
  isAdmin = true
  auditQueries.length = 0
})

describe('LoginSessionsSection', () => {
  it('shows From, Client and Uses, and "never" for a session never used', () => {
    sessions = [
      session({
        id: 'a',
        lastUsedFrom: '203.0.113.9',
        lastUsedClient: 'Mozilla/5.0 Firefox/120.0',
        useCount: 12,
      }),
      session({ id: 'b', lastUsedAt: null, createdAt: NOW - 5 }),
    ]
    render(<LoginSessionsSection />)
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
      expect.arrayContaining(['From', 'Client', 'Uses']),
    )
    expect(screen.getByText('203.0.113.9')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getAllByText('Never').length).toBeGreaterThan(0)
  })

  it('an admin opens the per-credential history, queried by that credential id', () => {
    sessions = [session({ id: 'other', useCount: 4 })]
    render(<LoginSessionsSection />)
    fireEvent.click(screen.getByRole('button', { name: /history/i }))
    expect(auditQueries.at(-1)).toMatchObject({ credentialId: 'other' })
    expect(screen.getByText('203.0.113.9')).toBeTruthy()
    expect(screen.getByText('client: Safari')).toBeTruthy()
  })

  it('a non-admin is not offered the history', () => {
    isAdmin = false
    sessions = [session({ id: 'other', useCount: 4 })]
    render(<LoginSessionsSection />)
    expect(screen.queryByRole('button', { name: /history/i })).toBeNull()
  })

  it('marks the current session; it has no Sign out and no checkbox', () => {
    sessions = [
      session({ id: 'here', current: true, createdAt: NOW - 1 }),
      session({ id: 'other', userId: 'u-alice', createdAt: NOW - 2 }),
    ]
    render(<LoginSessionsSection />)
    const [here, other] = screen.getAllByRole('row').slice(1)
    if (here === undefined || other === undefined) throw new Error('rows missing')
    expect(within(here).getByText('This session')).toBeTruthy()
    expect(within(here).queryByRole('checkbox')).toBeNull()
    expect(within(here).queryByRole('button', { name: /sign out/i })).toBeNull()
    expect(within(other).getByText('alice')).toBeTruthy()
    expect(within(other).getByText('Safari on macOS')).toBeTruthy()
    expect(within(other).getByRole('button', { name: /sign out/i })).toBeTruthy()
  })

  it('"Select all shown" never includes the current session', async () => {
    sessions = [
      session({ id: 'here', current: true }),
      session({ id: 'a', userId: 'u-alice' }),
      session({ id: 'b', userId: 'u-alice' }),
    ]
    render(<LoginSessionsSection />)
    fireEvent.click(screen.getByRole('button', { name: 'Select all 2 shown' }))
    promptAnswer = '2'
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke 2 sessions…' }))
    })
    const sent = bulkMutate.mock.calls[0]?.[0] as { kind?: string; ids: string[] }
    // Revocation is by credential id (D892): the hub finds each id itself.
    expect(sent.kind).toBeUndefined()
    expect(sent.ids.toSorted()).toEqual(['a', 'b'])
  })

  it('signs out one session by id', async () => {
    sessions = [session({ id: 'a', userId: 'u-alice' })]
    render(<LoginSessionsSection />)
    fireEvent.click(screen.getByRole('button', { name: /sign out/i }))
    await waitFor(() => expect(revokeMutate).toHaveBeenCalledWith({ id: 'a' }))
  })

  it('lists pending terminal sign-ins without a code and denies by request id', () => {
    sessions = []
    pendingTerminals = [
      {
        requestId: 'r-1',
        ip: '203.0.113.7',
        client: 'dominevo-cli/1.2',
        createdAt: NOW - 20_000,
        expiresAt: NOW + 280_000,
      },
    ]
    render(<LoginSessionsSection />)
    const card = screen.getByTestId('pending-terminal-signins')
    expect(card.textContent).toContain('Pending terminal sign-ins')
    expect(card.textContent).toContain('203.0.113.7')
    fireEvent.click(within(card).getByRole('button', { name: 'Not me' }))
    expect(denyMutate).toHaveBeenCalledWith({ requestId: 'r-1' })
  })

  it('shows no card when nothing is pending', () => {
    sessions = []
    render(<LoginSessionsSection />)
    expect(screen.queryByTestId('pending-terminal-signins')).toBeNull()
  })
})
