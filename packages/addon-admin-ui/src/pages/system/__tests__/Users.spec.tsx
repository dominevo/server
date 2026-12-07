/**
 * Users page: the per-row enable switch (locked for your own row and the last break-glass admin,
 * server refusals shown as the translated message) and the create dialog's no-password mode.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PageShell } from '@dominevo/ui-library'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const st = vi.hoisted(() => ({
  users: [] as unknown[],
  formState: { mode: 'closed' } as { mode: string; id?: string },
  setDisabled: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  setProfile: vi.fn(),
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useConfirm: () => vi.fn(),
  usePrompt: () => vi.fn(),
  useUserManagementListUsers: () => ({
    data: st.users,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useUserManagementCreateUser: () => ({
    mutateAsync: st.create,
    isPending: false,
    reset: vi.fn(),
  }),
  useUserManagementDeleteUser: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUserManagementUpdateUser: () => ({
    mutateAsync: st.update,
    isPending: false,
    reset: vi.fn(),
  }),
  useUserManagementResetPassword: () => ({ mutate: vi.fn(), isPending: false }),
  useUserManagementSetUserAccess: () => ({ mutateAsync: vi.fn() }),
  useUserManagementSetUserProfile: () => ({
    mutateAsync: st.setProfile,
    isPending: false,
  }),
  useUserManagementSetUserDisabled: () => ({
    mutateAsync: st.setDisabled,
    isPending: false,
    variables: undefined,
  }),
  useItemFormUrl: () => ({
    state: st.formState,
    openNew: vi.fn(),
    openEdit: vi.fn(),
    close: vi.fn(),
  }),
}))
vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u-me' } }),
}))
vi.mock('../../../components/AdminPage', () => ({
  AdminPage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import { UsersPage } from '../Users'

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  username: id,
  isAdmin: false,
  allowedProviders: '*',
  allowedDevices: {},
  scopes: [],
  totpEnabled: false,
  hasPassword: true,
  email: null,
  displayName: null,
  disabled: false,
  breakGlass: false,
  createdAt: 0,
  updatedAt: 0,
  ...over,
})

function mount() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <PageShell title="Users & access">
          <UsersPage />
        </PageShell>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  st.setDisabled.mockReset()
  st.create.mockReset()
  st.update.mockReset()
  st.setProfile.mockReset()
  st.formState = { mode: 'closed' }
  st.users = [
    row('u-me', { isAdmin: true, breakGlass: true }),
    row('u-ann', { displayName: 'Ann Example', email: 'ann@example.com' }),
    row('u-idp', { hasPassword: false }),
    row('u-off', { disabled: true }),
  ]
})

describe('Users header', () => {
  it('offers Create User on a plain visit', () => {
    mount()
    expect(screen.getByRole('button', { name: 'Create User' })).toBeTruthy()
  })
})

describe('Users row', () => {
  it('shows display name, email and the status badges', () => {
    mount()
    expect(screen.getByText('Ann Example')).toBeTruthy()
    expect(screen.getByText(/ann@example\.com/)).toBeTruthy()
    expect(screen.getByTestId('user-badge-disabled-u-off')).toBeTruthy()
    expect(screen.getByTestId('user-badge-nopassword-u-idp')).toBeTruthy()
    expect(screen.getByTestId('user-badge-breakglass-u-me')).toBeTruthy()
  })

  it('locks your own switch and calls setUserDisabled for another row', async () => {
    st.setDisabled.mockResolvedValue(undefined)
    mount()
    expect((screen.getByTestId('user-enabled-u-me') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByTestId('user-enabled-u-ann'))
    await waitFor(() =>
      expect(st.setDisabled).toHaveBeenCalledWith({ id: 'u-ann', disabled: true }),
    )
  })

  it('re-enables a disabled account', async () => {
    st.setDisabled.mockResolvedValue(undefined)
    mount()
    fireEvent.click(screen.getByTestId('user-enabled-u-off'))
    await waitFor(() =>
      expect(st.setDisabled).toHaveBeenCalledWith({ id: 'u-off', disabled: false }),
    )
  })

  it('shows the server message when the change is refused', async () => {
    st.setDisabled.mockRejectedValue(new Error('Cannot disable "u-ann": last administrator'))
    mount()
    fireEvent.click(screen.getByTestId('user-enabled-u-ann'))
    expect(await screen.findByText(/last administrator/)).toBeTruthy()
  })
})

describe('Create user dialog', () => {
  beforeEach(() => {
    st.formState = { mode: 'new' }
  })

  it('hides the password and locks Admin in identity-provider mode, then creates without a password', async () => {
    st.create.mockResolvedValue(undefined)
    mount()
    fireEvent.change(screen.getByTestId('user-form-username'), { target: { value: 'ann2' } })
    expect(screen.getByTestId('user-form-password')).toBeTruthy()
    fireEvent.click(screen.getByTestId('user-form-idp'))
    expect(screen.queryByTestId('user-form-password')).toBeNull()
    expect((screen.getByTestId('user-form-admin') as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }))
    await waitFor(() =>
      expect(st.create).toHaveBeenCalledWith({
        username: 'ann2',
        forIdpLinking: true,
        isAdmin: false,
      }),
    )
  })
})

describe('Edit user dialog', () => {
  beforeEach(() => {
    st.formState = { mode: 'edit', id: 'u-ann' }
    st.update.mockResolvedValue(undefined)
    st.setProfile.mockResolvedValue(undefined)
  })

  it('saves email and display name through setUserProfile only', async () => {
    mount()
    fireEvent.change(screen.getByTestId('user-form-email'), {
      target: { value: 'ann.new@example.com' },
    })
    fireEvent.change(screen.getByTestId('user-form-display-name'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() =>
      expect(st.setProfile).toHaveBeenCalledWith({
        id: 'u-ann',
        email: 'ann.new@example.com',
        displayName: null,
      }),
    )
    expect(st.update).not.toHaveBeenCalled()
  })

  it('saves only the admin flag through updateUser when the profile is untouched', async () => {
    mount()
    fireEvent.click(screen.getByTestId('user-form-admin'))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(st.update).toHaveBeenCalledWith({ id: 'u-ann', isAdmin: true }))
    expect(st.setProfile).not.toHaveBeenCalled()
  })

  it('says the admin change was saved when the profile write then fails', async () => {
    st.setProfile.mockRejectedValue(new Error('email already used'))
    mount()
    fireEvent.click(screen.getByTestId('user-form-admin'))
    fireEvent.change(screen.getByTestId('user-form-email'), { target: { value: 'x@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await screen.findByText(/admin change was saved.*email already used/i)).toBeTruthy()
    expect(st.update).toHaveBeenCalled()
  })

  it('locks Admin for a passwordless non-admin account', () => {
    st.formState = { mode: 'edit', id: 'u-idp' }
    mount()
    expect((screen.getByTestId('user-form-admin') as HTMLInputElement).disabled).toBe(true)
  })
})
