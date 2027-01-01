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
  rename: vi.fn(),
  transfer: vi.fn(),
  setAccess: vi.fn(),
  roleRequest: { isAdmin: true, access: { kind: 'admin' } } as {
    isAdmin: boolean
    access: unknown
  },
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
  useUserManagementRenameUser: () => ({
    mutateAsync: st.rename,
    isPending: false,
    reset: vi.fn(),
  }),
  useUserManagementTransferBreakGlass: () => ({ mutateAsync: st.transfer, isPending: false }),
  useUserManagementResetPassword: () => ({ mutate: vi.fn(), isPending: false }),
  useUserManagementSetUserAccess: () => ({ mutateAsync: st.setAccess }),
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

vi.mock('../../../components/users/UserAccessModal', () => ({
  UserAccessModal: ({ onSubmit }: { onSubmit: (request: unknown) => void }) => (
    <button type="button" onClick={() => onSubmit(st.roleRequest)}>
      save role
    </button>
  ),
}))

import { UsersPage } from '../Users'

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  username: id,
  isAdmin: false,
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
  st.rename.mockReset()
  st.transfer.mockReset()
  st.setAccess.mockReset()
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
  })

  it('marks the break-glass holder with an icon only, no label', () => {
    mount()
    const icon = screen.getByTestId('user-badge-breakglass-u-me')
    expect(icon.getAttribute('aria-label')).toBe('Emergency administrator')
    expect(icon.textContent).toBe('')
    expect(screen.queryByText(/emergency administrator/i)).toBeNull()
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

describe('Break-glass transfer', () => {
  beforeEach(() => {
    st.users = [
      row('u-me', { isAdmin: true, breakGlass: true }),
      row('u-adm', { isAdmin: true, displayName: 'Second Admin' }),
      row('u-adm-off', { isAdmin: true, disabled: true, displayName: 'Disabled Admin' }),
      row('u-adm-nopw', { isAdmin: true, hasPassword: false, displayName: 'Idp Admin' }),
      row('u-plain', { displayName: 'Plain Viewer' }),
    ]
  })

  function openDialog(): void {
    mount()
    fireEvent.click(screen.getByTestId('user-badge-breakglass-u-me'))
    expect(screen.getByTestId('breakglass-hint').textContent).toMatch(/identity provider is down/)
    fireEvent.click(screen.getByTestId('user-breakglass-move-u-me'))
  }

  it('lists only enabled administrators with a password, never the holder', () => {
    openDialog()
    fireEvent.click(screen.getByTestId('breakglass-target'))
    expect(screen.getByRole('option', { name: 'Second Admin' })).toBeTruthy()
    for (const hidden of ['Disabled Admin', 'Idp Admin', 'Plain Viewer', 'u-me']) {
      expect(screen.queryByRole('option', { name: hidden })).toBeNull()
    }
  })

  it('calls transferBreakGlass with the chosen id and the caller password', async () => {
    st.transfer.mockResolvedValue({ success: true })
    openDialog()
    fireEvent.click(screen.getByTestId('breakglass-target'))
    fireEvent.click(screen.getByRole('option', { name: 'Second Admin' }))
    fireEvent.change(screen.getByTestId('breakglass-password'), { target: { value: 'my-pass-1' } })
    fireEvent.click(screen.getByTestId('breakglass-confirm'))
    await waitFor(() =>
      expect(st.transfer).toHaveBeenCalledWith({ toUserId: 'u-adm', password: 'my-pass-1' }),
    )
  })

  it('shows a refused password inline, translated', async () => {
    st.transfer.mockRejectedValue(
      Object.assign(new Error('Password is incorrect'), {
        data: { i18n: { code: 'auth.password-incorrect' } },
      }),
    )
    openDialog()
    fireEvent.click(screen.getByTestId('breakglass-target'))
    fireEvent.click(screen.getByRole('option', { name: 'Second Admin' }))
    fireEvent.change(screen.getByTestId('breakglass-password'), { target: { value: 'nope' } })
    fireEvent.click(screen.getByTestId('breakglass-confirm'))
    expect((await screen.findByTestId('breakglass-error')).textContent).toBe(
      'Your password is incorrect.',
    )
  })
})

describe('Rename in the edit dialog', () => {
  beforeEach(() => {
    st.formState = { mode: 'edit', id: 'u-ann' }
    st.update.mockResolvedValue(undefined)
    st.setProfile.mockResolvedValue(undefined)
  })

  it('makes the username editable and calls renameUser', async () => {
    st.rename.mockResolvedValue({ success: true })
    mount()
    const input = screen.getByTestId('user-form-username') as HTMLInputElement
    expect(input.disabled).toBe(false)
    fireEvent.change(input, { target: { value: 'ann-renamed' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() =>
      expect(st.rename).toHaveBeenCalledWith({ id: 'u-ann', username: 'ann-renamed' }),
    )
  })

  it('does not call renameUser when the name is unchanged', async () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(st.update).not.toHaveBeenCalled())
    expect(st.rename).not.toHaveBeenCalled()
  })

  it('shows a taken name inline and keeps the dialog open', async () => {
    st.rename.mockRejectedValue(
      Object.assign(new Error('User exists'), { data: { i18n: { code: 'system.user-exists' } } }),
    )
    mount()
    fireEvent.change(screen.getByTestId('user-form-username'), { target: { value: 'u-me' } })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(await screen.findByText('This username is already taken.')).toBeTruthy()
    expect(screen.getByTestId('user-form-dialog')).toBeTruthy()
  })
})

describe('Saving a role', () => {
  const VIEWER_ACCESS = { kind: 'grants', items: [{ kind: 'all-devices' }] }

  function saveRoleOf(id: string, isAdmin: boolean): void {
    st.roleRequest = { isAdmin, access: isAdmin ? { kind: 'admin' } : VIEWER_ACCESS }
    mount()
    fireEvent.click(screen.getByTestId(`user-access-${id}`))
    fireEvent.click(screen.getByRole('button', { name: 'save role' }))
  }

  it('stores no access for an administrator who stays one', async () => {
    saveRoleOf('u-me', true)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'save role' })).toBeNull())
    expect(st.setAccess).not.toHaveBeenCalled()
  })

  it('stores the access of an administrator who becomes a viewer', async () => {
    saveRoleOf('u-me', false)
    await waitFor(() =>
      expect(st.setAccess).toHaveBeenCalledWith({ userId: 'u-me', access: VIEWER_ACCESS }),
    )
    expect(st.update).toHaveBeenCalledWith({ id: 'u-me', isAdmin: false })
  })

  it('stores the access of a person who stays a viewer', async () => {
    saveRoleOf('u-ann', false)
    await waitFor(() =>
      expect(st.setAccess).toHaveBeenCalledWith({ userId: 'u-ann', access: VIEWER_ACCESS }),
    )
  })
})
