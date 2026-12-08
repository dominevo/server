// @vitest-environment jsdom
/**
 * The owner row of a device page: admin only, saved through Save / Discard, and the Share button
 * (which opens the generic share dialog) only for a device that has an owner.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const setOwnerMutate = vi.fn()
const setOwnerMutateAsync = vi.fn(async () => undefined)
let isAdmin = true

vi.mock('../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { isAdmin } }),
}))

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return {
    ...actual,
    useUserManagementListUsers: () => ({
      data: [
        { id: 'u-ann', username: 'ann' },
        { id: 'u-bob', username: 'bob' },
      ],
    }),
    useDeviceManagerSetOwner: () => ({
      mutate: setOwnerMutate,
      mutateAsync: setOwnerMutateAsync,
      isPending: false,
      error: null,
    }),
    ShareDialog: (props: {
      open: boolean
      resourceName: string
      resource: { kind: string; id: string }
    }) =>
      props.open ? (
        <div data-testid="share-dialog-stub" data-resource={JSON.stringify(props.resource)}>
          {props.resourceName}
        </div>
      ) : null,
  }
})

import { PageSaveProvider } from '../../settings/page-save'
import { DeviceOwnerCard } from '../DeviceOwnerCard'

function renderCard(ownerUserId: string | null): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <DeviceOwnerCard deviceId={7} deviceName="Ann's phone" ownerUserId={ownerUserId} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  isAdmin = true
  setOwnerMutate.mockReset()
  setOwnerMutateAsync.mockClear()
})
afterEach(cleanup)

describe('DeviceOwnerCard', () => {
  it('is not rendered for a non-admin', () => {
    isAdmin = false
    renderCard('u-ann')
    expect(screen.queryByTestId('device-owner-card')).toBeNull()
  })

  it('shows the owner by name', () => {
    renderCard('u-ann')
    expect(screen.getByRole('combobox').textContent).toContain('ann')
  })

  it('writes nothing until Save, and Discard restores the stored owner', () => {
    renderCard('u-ann')
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: 'bob' }))
    expect(setOwnerMutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /discard/i }))
    expect(screen.getByRole('combobox').textContent).toContain('ann')
    expect(screen.queryByRole('button', { name: /^save$/i })).toBeNull()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: 'bob' }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(setOwnerMutate).toHaveBeenCalledWith({ deviceId: 7, userId: 'u-bob' })
  })

  it('clears the owner with null', () => {
    renderCard('u-ann')
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: /no owner/i }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(setOwnerMutate).toHaveBeenCalledWith({ deviceId: 7, userId: null })
  })

  it('offers Share only for an owned device', () => {
    renderCard(null)
    expect(screen.queryByRole('button', { name: /^share$/i })).toBeNull()
    cleanup()
    renderCard('u-ann')
    fireEvent.click(screen.getByRole('button', { name: /^share$/i }))
    const stub = screen.getByTestId('share-dialog-stub')
    expect(stub.textContent).toBe("Ann's phone")
    expect(JSON.parse(stub.getAttribute('data-resource') ?? 'null')).toEqual({
      kind: 'device',
      id: '7',
    })
  })

  describe('inside a page save bar (the Customize tab)', () => {
    function renderHosted(): void {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      render(
        <QueryClientProvider client={client}>
          <PageSaveProvider>
            <DeviceOwnerCard deviceId={7} deviceName="Ann's phone" ownerUserId="u-ann" />
          </PageSaveProvider>
        </QueryClientProvider>,
      )
    }

    it('draws no bar of its own: the page bar saves the owner', async () => {
      renderHosted()
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(screen.getByRole('option', { name: 'bob' }))
      // One Save on the page, and it is not inside the card.
      expect(screen.getAllByRole('button', { name: /^save$/i })).toHaveLength(1)
      const card = screen.getByTestId('device-owner-card')
      expect(within(card).queryByRole('button', { name: /^save$/i })).toBeNull()
      expect(setOwnerMutateAsync).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
      await waitFor(() =>
        expect(setOwnerMutateAsync).toHaveBeenCalledWith({ deviceId: 7, userId: 'u-bob' }),
      )
      expect(setOwnerMutate).not.toHaveBeenCalled()
    })
  })
})
