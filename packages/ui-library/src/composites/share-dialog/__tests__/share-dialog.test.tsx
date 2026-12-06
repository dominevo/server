import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShareGrant, ShareResource } from '@dominevo/types'

const grantMutate = vi.fn()
const revokeMutate = vi.fn()
let grants: readonly ShareGrant[] = []
let grantsPending = false

vi.mock('../../../generated/system-hooks', () => ({
  useSharingListGrants: () => ({
    data: grantsPending ? undefined : grants,
    isPending: grantsPending,
    refetch: async () => undefined,
  }),
  useSharingGrant: () => ({ mutate: grantMutate, isPending: false }),
  useSharingRevoke: () => ({ mutateAsync: revokeMutate, isPending: false }),
}))

// The confirm modal is its own component; here it answers yes and runs the work it was given.
vi.mock('../../confirm-dialog', async () => {
  const actual =
    await vi.importActual<typeof import('../../confirm-dialog')>('../../confirm-dialog')
  return {
    ...actual,
    useConfirm: () => async (options: { action?: () => Promise<unknown> }) => {
      await options.action?.()
      return true
    },
  }
})

import { ShareDialog } from '../ShareDialog'

const RESOURCE: ShareResource = { kind: 'device', id: '7' }
const USERS = [
  { id: 'u-owner', username: 'olivia' },
  { id: 'u-ann', username: 'ann' },
  { id: 'u-bob', username: 'bob' },
]

function grantOf(userId: string): ShareGrant {
  return { resource: RESOURCE, userId, grantedBy: 'u-owner', grantedAt: 1_700_000_000_000 }
}

function open(ownerUserId: string | null = 'u-owner'): void {
  render(
    <ShareDialog
      open
      onClose={() => undefined}
      resource={RESOURCE}
      resourceName="Phone"
      users={USERS}
      ownerUserId={ownerUserId}
    />,
  )
}

describe('ShareDialog', () => {
  beforeEach(() => {
    // jsdom does not implement <dialog>.showModal()/close(); stub them so the Dialog primitive runs.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true
    }
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false
    }
    grants = []
    grantsPending = false
    grantMutate.mockReset()
    revokeMutate.mockReset().mockResolvedValue({ removed: true })
  })
  afterEach(cleanup)

  it('lists who the resource is shared with by name', () => {
    grants = [grantOf('u-ann')]
    open()
    expect(screen.getByText('ann')).toBeTruthy()
    expect(screen.queryByText('bob')).toBeNull()
  })

  it('says nothing is shared only once the grants answered', () => {
    grantsPending = true
    open()
    expect(screen.queryByText(/not shared with anyone/i)).toBeNull()
    cleanup()
    grantsPending = false
    open()
    expect(screen.getByText(/not shared with anyone/i)).toBeTruthy()
  })

  it('grants the picked user, and offers neither the owner nor a user that already has access', () => {
    grants = [grantOf('u-ann')]
    open()
    fireEvent.click(screen.getByRole('combobox'))
    expect(screen.queryByRole('option', { name: 'olivia' })).toBeNull()
    expect(screen.queryByRole('option', { name: 'ann' })).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: 'bob' }))
    fireEvent.click(screen.getByRole('button', { name: /^share$/i }))
    expect(grantMutate).toHaveBeenCalledWith({ resource: RESOURCE, userId: 'u-bob' })
  })

  it('does not grant until a user is picked', () => {
    open()
    const share = screen.getByRole('button', { name: /^share$/i })
    expect(share.hasAttribute('disabled')).toBe(true)
    fireEvent.click(share)
    expect(grantMutate).not.toHaveBeenCalled()
  })

  it('revokes after the confirmation ran the work', async () => {
    grants = [grantOf('u-ann')]
    open()
    fireEvent.click(screen.getByRole('button', { name: /stop sharing with ann/i }))
    await waitFor(() =>
      expect(revokeMutate).toHaveBeenCalledWith({ resource: RESOURCE, userId: 'u-ann' }),
    )
  })
})
