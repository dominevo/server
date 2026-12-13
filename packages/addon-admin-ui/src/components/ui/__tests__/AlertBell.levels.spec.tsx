/// <reference types="@testing-library/jest-dom" />

/**
 * The bell announces what needs the operator (planning#1205): running
 * operations are pinned above the tabs, the Alerts tab holds the important
 * alerts, the Notifications tab the informational ones, and only important
 * alerts drive the badge (the server's unread count).
 */
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

expect.extend(jestDomMatchers)

const { state } = vi.hoisted(() => ({
  state: {
    alerts: [] as readonly Record<string, unknown>[],
    unread: 0,
  },
}))

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useClusterNodes: () => ({ nodes: [], isLoading: false, isError: false }),
    useAlertsGetUnreadCount: () => ({ data: state.unread }),
    useAlertsList: () => ({ data: state.alerts, isLoading: false }),
    useAlertsMarkRead: () => ({ mutate: vi.fn() }),
    useAlertsMarkAllRead: () => ({ mutate: vi.fn() }),
    useAlertsDismiss: () => ({ mutate: vi.fn() }),
    useLiveEvent: () => undefined,
  }
})

vi.mock('../AlertActionLink', () => ({
  AlertActionLink: ({ action }: { action: { label: string } }) => <span>{action.label}</span>,
}))

import { AlertBell } from '../AlertBell'

const base = {
  category: 'test',
  read: false,
  createdAt: Date.now(),
  updatedAt: Date.now(),
}

const RUNNING = {
  id: 'run-1',
  severity: 'info',
  status: 'in-progress',
  progress: 40,
  title: 'Model download',
  message: 'Fetching weights',
  ...base,
}
const IMPORTANT = {
  id: 'imp-1',
  severity: 'warning',
  status: 'active',
  title: 'Stream offline',
  message: 'Front door',
  ...base,
}
const INFO_WITH_ACTION = {
  id: 'imp-2',
  severity: 'info',
  status: 'active',
  title: 'Needs a sign-in',
  message: 'Reconnect',
  action: { label: 'Open', href: '/integrations' },
  ...base,
}
const INFORMATIONAL = {
  id: 'inf-1',
  severity: 'info',
  status: 'active',
  title: 'Addon installed',
  message: 'new-addon',
  ...base,
}

function openBell(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AlertBell />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Alerts' }))
}

beforeEach(() => {
  state.alerts = [RUNNING, IMPORTANT, INFO_WITH_ACTION, INFORMATIONAL]
  state.unread = 0
})

describe('AlertBell levels', () => {
  it('opens on the Alerts tab: important alerts only, the informational one is elsewhere', () => {
    openBell()
    expect(screen.getByRole('tab', { name: 'Alerts', selected: true })).toBeInTheDocument()
    expect(screen.getByText('Stream offline')).toBeInTheDocument()
    expect(screen.getByText('Needs a sign-in')).toBeInTheDocument()
    expect(screen.queryByText('Addon installed')).not.toBeInTheDocument()
  })

  it('the Notifications tab lists the informational alerts and none of the important ones', () => {
    openBell()
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Notifications' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }))
    expect(screen.getByText('Addon installed')).toBeInTheDocument()
    expect(screen.queryByText('Stream offline')).not.toBeInTheDocument()
    expect(screen.queryByText('Needs a sign-in')).not.toBeInTheDocument()
  })

  it('a running operation is pinned above the tabs on both tabs, with no dismiss', () => {
    openBell()
    const tablist = screen.getByRole('tablist')
    const running = screen.getByText('Model download')
    expect(running.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const card = running.closest('div.border-l-2')
    expect(card).not.toBeNull()
    expect(within(card as HTMLElement).queryByTitle('Dismiss')).not.toBeInTheDocument()
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Notifications' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }))
    expect(screen.getByText('Model download')).toBeInTheDocument()
  })

  it('the badge is the server count of important alerts, never the informational ones', () => {
    state.unread = 2
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AlertBell />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.getByRole('button', { name: 'Alerts' })).toHaveTextContent('2')
  })

  it('with only informational alerts the badge is absent and the Alerts tab says so', () => {
    state.alerts = [INFORMATIONAL]
    state.unread = 0
    openBell()
    expect(screen.getByRole('button', { name: 'Alerts' })).toHaveTextContent('')
    expect(screen.getByText('No alerts')).toBeInTheDocument()
  })
})
