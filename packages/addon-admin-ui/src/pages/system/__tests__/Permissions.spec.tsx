// @vitest-environment jsdom
/**
 * Identity → Permissions: the viewer role's overrides, edited as a local draft and written
 * once, on Save (planning#921). Discard returns to the server state.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const h = vi.hoisted(() => ({ mutate: vi.fn() }))

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    usePermissionsGetCatalog: () => ({
      data: {
        entries: [
          {
            kind: 'app-root',
            id: 'app:viewer',
            app: 'viewer',
            addonId: 'a',
            label: { key: 'k.root', fallback: 'Viewer app' },
            defaultRoles: ['admin', 'viewer'],
          },
          {
            kind: 'feature',
            id: 'analytics.retrain',
            app: 'viewer',
            addonId: 'a',
            label: { key: 'k.retrain', fallback: 'Retraining' },
            defaultRoles: ['admin'],
          },
        ],
      },
      isLoading: false,
      isError: false,
    }),
    usePermissionsGetRoleOverrides: () => ({
      data: { viewer: { 'app:viewer': 'grant', 'gone.addon': 'revoke' } },
      isLoading: false,
      isError: false,
    }),
    usePermissionsSetRoleOverrides: () => ({
      mutate: h.mutate,
      isPending: false,
    }),
  }
})

const { PermissionsPage } = await import('../Permissions')

function mount(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PermissionsPage />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  h.mutate.mockReset()
})

describe('PermissionsPage', () => {
  it('writes nothing until Save, then sends the whole viewer map', () => {
    mount()
    const row = screen.getByTestId('permission-row-analytics.retrain')
    fireEvent.click(within(row).getByRole('radio', { name: 'Granted' }))
    expect(h.mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(h.mutate).toHaveBeenCalledWith({
      viewer: { 'app:viewer': 'grant', 'gone.addon': 'revoke', 'analytics.retrain': 'grant' },
    })
  })

  it('counts only the changes the tree shows', () => {
    mount()
    expect(screen.getByText('1 permission changed from default')).toBeDefined()
  })

  it('Discard returns to the stored overrides', () => {
    mount()
    const row = screen.getByTestId('permission-row-analytics.retrain')
    fireEvent.click(within(row).getByRole('radio', { name: 'Revoked' }))
    fireEvent.click(screen.getByRole('button', { name: /discard/i }))
    expect(
      within(screen.getByTestId('permission-row-analytics.retrain'))
        .getByRole('radio', { name: 'Default (off)' })
        .getAttribute('aria-checked'),
    ).toBe('true')
  })
})
