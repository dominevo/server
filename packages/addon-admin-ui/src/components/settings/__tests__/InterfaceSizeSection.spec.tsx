/**
 * "Interface size": the select shows the stored size, a change is written
 * through the account-preference hook, and nothing is written while the row is
 * pending, failed to load, or unreadable.
 */
import { selectOption } from '@dominevo/ui-library/testing'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountInterfaceSizeState } from '@dominevo/ui-library'
import i18n from '../../../i18n'

let state: AccountInterfaceSizeState
const update = vi.fn()

vi.mock('@dominevo/ui-library', async () => {
  const actual =
    await vi.importActual<typeof import('@dominevo/ui-library')>('@dominevo/ui-library')
  return { ...actual, useAccountInterfaceSize: () => state }
})

import { InterfaceSizeSection } from '../InterfaceSizeSection'

const ready = (
  value: AccountInterfaceSizeState['value'],
  overrides: Partial<AccountInterfaceSizeState> = {},
): AccountInterfaceSizeState => ({ status: 'ok', value, writable: true, update, ...overrides })

beforeEach(async () => {
  await i18n.changeLanguage('en')
  update.mockReset()
  update.mockResolvedValue(undefined)
  state = ready('default')
})

describe('InterfaceSizeSection', () => {
  it('shows the stored size', () => {
    state = ready('large')
    render(<InterfaceSizeSection />)
    expect(screen.getByLabelText('Size')).toHaveProperty('value', 'large')
  })

  it('writes the size picked', async () => {
    render(<InterfaceSizeSection />)
    selectOption(screen.getByLabelText('Size'), 'compact')
    expect(update).toHaveBeenCalledWith('compact')
    await waitFor(() => expect(screen.getByLabelText('Size')).toHaveProperty('disabled', false))
  })

  it('cannot be changed while the row has not answered', () => {
    state = ready('default', { status: 'pending', writable: false })
    render(<InterfaceSizeSection />)
    expect(screen.getByLabelText('Size')).toHaveProperty('disabled', true)
  })

  it('says so when the read failed, and does not allow a write', () => {
    state = ready('default', { status: 'error', writable: false })
    render(<InterfaceSizeSection />)
    expect(screen.getByText('Your interface size could not be read.')).toBeTruthy()
    expect(screen.getByLabelText('Size')).toHaveProperty('disabled', true)
  })

  it('leaves an unreadable stored row alone and says why', () => {
    state = ready('default', { writable: false })
    render(<InterfaceSizeSection />)
    expect(screen.getByText(/format this version cannot read/)).toBeTruthy()
    expect(screen.getByLabelText('Size')).toHaveProperty('disabled', true)
  })

  it('shows the reason when a write fails', async () => {
    update.mockRejectedValue(new Error('the row changed while saving'))
    render(<InterfaceSizeSection />)
    selectOption(screen.getByLabelText('Size'), 'large')
    expect(await screen.findByText('the row changed while saving')).toBeTruthy()
  })
})
