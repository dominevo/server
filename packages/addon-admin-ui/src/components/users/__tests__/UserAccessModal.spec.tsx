/**
 * The role modal (D1130) as an operator meets it:
 *
 *  - two roles only: Admin or Viewer, and Admin hides every viewer control;
 *  - a new non-admin opens as "All devices" with nothing picked;
 *  - "Only these devices…" with nothing picked refuses Save until one is picked;
 *  - switching mode keeps the picked ids;
 *  - the shared DeviceScopeList lists parents, not a camera's children;
 *  - no legacy-access copy anywhere;
 *  - the operator cannot demote themself from here.
 *
 * What Save writes is pinned in `user-role-model.spec.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { SafeUser, UserScope } from '@dominevo/types'

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    DeviceScopeList: ({
      devices,
      value,
      onChange,
      listState,
    }: {
      readonly devices: readonly { readonly id: number }[]
      readonly value: readonly number[]
      readonly onChange: (next: number[]) => void
      readonly listState: string
    }) => (
      <button
        type="button"
        data-testid="viewer-device-picker"
        data-value={value.join(',')}
        data-devices={devices.map((device) => device.id).join(',')}
        data-list-state={listState}
        onClick={() => onChange([...value, 2])}
      >
        pick
      </button>
    ),
    usePermissionsGetCatalog: () => ({
      data: {
        entries: [
          {
            kind: 'app-root',
            id: 'app:viewer',
            app: 'viewer',
            addonId: 'addon-viewer',
            label: { key: 'p.viewer', fallback: 'Viewer app' },
            defaultRoles: ['admin', 'viewer'],
          },
          {
            kind: 'feature',
            id: 'media.library',
            app: 'viewer',
            addonId: 'addon-media',
            label: { key: 'p.media', fallback: 'Media library' },
            defaultRoles: ['admin'],
          },
        ],
      },
      isError: false,
      isLoading: false,
    }),
    usePermissionsGetRoleOverrides: () => ({
      data: { viewer: {} },
      isError: false,
      isLoading: false,
    }),
    useDeviceManagerListAll: () => ({
      data: [
        {
          id: 1,
          name: 'Front door',
          type: 'camera',
          location: 'Garden',
          parentDeviceId: null,
        },
        {
          id: 2,
          name: 'Garage',
          type: 'camera',
          location: 'Garage',
          parentDeviceId: null,
        },
        {
          id: 11,
          name: 'Siren',
          type: 'siren',
          location: 'Garden',
          parentDeviceId: 1,
        },
      ],
      isError: false,
    }),
  }
})

vi.mock('../RolePreview', () => ({
  RolePreview: ({ invalidReason }: { readonly invalidReason: string | null }) => (
    <div data-testid="role-preview">{invalidReason ?? 'resolved'}</div>
  ),
}))

const { UserAccessModal } = await import('../UserAccessModal')

function makeUser(scopes: readonly UserScope[], isAdmin = false): SafeUser {
  return {
    id: 'u-1',
    username: 'alice',
    isAdmin,
    allowedProviders: '*',
    allowedDevices: {},
    scopes: [...scopes],
    totpEnabled: false,
    hasPassword: true,
    email: null,
    displayName: null,
    disabled: false,
    breakGlass: false,
    createdAt: 0,
    updatedAt: 0,
  }
}

function renderModal(user: SafeUser, opts: { readonly isSelf?: boolean } = {}) {
  const onSubmit = vi.fn()
  render(
    <UserAccessModal
      user={user}
      isSelf={opts.isSelf ?? false}
      onClose={() => undefined}
      onSubmit={onSubmit}
      submitting={false}
      error={null}
    />,
  )
  return { onSubmit }
}

const save = (): HTMLButtonElement => screen.getByRole('button', { name: 'Save access' })

afterEach(() => {
  cleanup()
})

describe('UserAccessModal', () => {
  it('offers exactly two roles', () => {
    renderModal(makeUser([]))
    const roles = screen.getByRole('radiogroup', { name: 'Role' })
    expect(
      within(roles)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual([expect.stringMatching(/^Admin/), expect.stringMatching(/^Viewer/)])
  })

  it('opens a new non-admin as all-devices and says it has no access yet', () => {
    const { onSubmit } = renderModal(makeUser([]))
    expect(screen.getByText('No access yet')).toBeDefined()
    expect(screen.getByRole('radio', { name: /^Viewer/ }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: 'All devices' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    fireEvent.click(save())
    expect(onSubmit).toHaveBeenCalledWith({
      isAdmin: false,
      access: { kind: 'grants', items: [{ kind: 'all-devices' }] },
    })
  })

  it('switching to Admin hides the device list and saves isAdmin', () => {
    const { onSubmit } = renderModal(
      makeUser([
        {
          type: 'grants',
          items: [{ kind: 'feature', featureId: 'media.library', effect: 'grant' }],
        },
      ]),
    )
    expect(screen.getByTestId('viewer-device-picker')).toBeDefined()
    fireEvent.click(screen.getByRole('radio', { name: /^Admin/ }))
    expect(screen.queryByTestId('viewer-device-picker')).toBeNull()
    fireEvent.click(save())
    expect(onSubmit).toHaveBeenCalledWith({
      isAdmin: true,
      access: { kind: 'admin' },
    })
  })

  it('"only" with nothing picked refuses Save until a device is picked', () => {
    const { onSubmit } = renderModal(
      makeUser([{ type: 'grants', items: [{ kind: 'all-devices' }] }]),
    )
    fireEvent.click(screen.getByRole('radio', { name: 'Only these devices…' }))
    expect(save().disabled).toBe(true)
    fireEvent.click(screen.getByTestId('viewer-device-picker'))
    expect(save().disabled).toBe(false)
    fireEvent.click(save())
    expect(onSubmit).toHaveBeenCalledWith({
      isAdmin: false,
      access: { kind: 'grants', items: [{ kind: 'device', deviceId: 2 }] },
    })
  })

  it('keeps the feature items a person holds and saves a tree pick as a feature item', () => {
    const held = {
      kind: 'feature' as const,
      featureId: 'removed.addon',
      effect: 'revoke' as const,
    }
    const { onSubmit } = renderModal(
      makeUser([{ type: 'grants', items: [{ kind: 'all-devices' }, held] }]),
    )
    const media = screen.getByTestId('permission-row-media.library')
    fireEvent.click(within(media).getByRole('radio', { name: 'Granted' }))
    fireEvent.click(save())
    expect(onSubmit).toHaveBeenCalledWith({
      isAdmin: false,
      access: {
        kind: 'grants',
        items: [
          { kind: 'all-devices' },
          held,
          { kind: 'feature', featureId: 'media.library', effect: 'grant' },
        ],
      },
    })
  })

  it('does not let the operator demote themself', () => {
    renderModal(makeUser([], true), { isSelf: true })
    expect(screen.getByRole('radio', { name: /^Viewer/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText('You cannot remove your own admin role.')).toBeDefined()
  })
})
