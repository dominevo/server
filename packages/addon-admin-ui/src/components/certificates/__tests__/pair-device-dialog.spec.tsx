// @vitest-environment jsdom
/**
 * The pairing code step says WHICH phone and WHICH account the code is for: a
 * device name alone does not tell two people's phones apart.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface StartInput {
  readonly userId: string
  readonly deviceName: string
}

const h = vi.hoisted(() => ({
  variables: undefined as { userId: string; deviceName: string } | undefined,
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  QrCode: () => <span>qr</span>,
  trpc: {
    deviceCredentials: {
      startEnrollment: {
        useMutation: () => ({
          mutate: vi.fn(),
          reset: vi.fn(),
          isPending: false,
          isError: false,
          error: null,
          variables: h.variables,
          data:
            h.variables === undefined
              ? undefined
              : {
                  enrollUrl: 'https://hub.example.com/enroll#code',
                  expiresAt: Date.now() + 600_000,
                  hubOrigin: 'https://hub.example.com',
                },
        }),
      },
    },
  },
}))

import { PairDeviceDialog } from '../PairDeviceDialog'

const USERS = [
  { id: 'u1', username: 'anna' },
  { id: 'u2', username: 'marco' },
  { id: 'u3', username: 'gr', displayName: 'Giulia R.' },
]

function renderDialog(variables: StartInput | undefined): void {
  h.variables = variables
  render(<PairDeviceDialog open users={USERS} onClose={vi.fn()} onPaired={vi.fn()} />)
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false
  }
})
afterEach(cleanup)

describe('PairDeviceDialog', () => {
  it('names the device and the account on the code step', () => {
    renderDialog({ userId: 'u2', deviceName: 'iPhone' })
    expect(screen.getByTestId('pair-issued-for').textContent).toBe('iPhone · account marco')
  })

  it('names the account as the owner badge does: the display name when it has one', () => {
    renderDialog({ userId: 'u3', deviceName: 'iPad' })
    expect(screen.getByTestId('pair-issued-for').textContent).toBe('iPad · account Giulia R.')
  })

  it('names only the device when the account is not in the user list', () => {
    renderDialog({ userId: 'gone', deviceName: 'iPhone' })
    expect(screen.getByTestId('pair-issued-for').textContent).toBe('iPhone')
  })

  it('shows no code line before a code was created', () => {
    renderDialog(undefined)
    expect(screen.queryByTestId('pair-issued-for')).toBeNull()
  })
})
