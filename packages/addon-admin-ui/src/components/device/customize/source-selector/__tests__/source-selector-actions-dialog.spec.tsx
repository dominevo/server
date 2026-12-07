/**
 * The linked-actions picker: nothing offered says why, and the hub's own
 * actions group under "Internal" while a provider's group under its addon id.
 */
import type { ActionEntry } from '@dominevo/types'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import '../../../../../i18n'
import { installDialogPolyfill } from '../../assignments/__tests__/dialog-polyfill'
import { SourceSelectorActionsDialog } from '../SourceSelectorActionsDialog'

beforeAll(() => {
  installDialogPolyfill()
  class FakeResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', {
    writable: true,
    value: FakeResizeObserver,
  })
})
afterEach(cleanup)

const entry = (id: string, name: string, readOnly: boolean): ActionEntry => ({
  id,
  name,
  readOnly,
  addonId: readOnly ? 'provider-homeassistant' : 'automation',
  source: readOnly ? 'addon' : 'internal',
  status: { isRunning: false, lastRunAt: null, lastError: null },
})

describe('SourceSelectorActionsDialog', () => {
  it('says every action is already linked when there is nothing to offer', () => {
    render(
      <SourceSelectorActionsDialog
        open
        title="Link actions"
        entries={[]}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByText('Every action is already linked.')).toBeTruthy()
  })

  it('groups by Internal and by addon id, and confirms the ticked ids', () => {
    const onConfirm = vi.fn()
    render(
      <SourceSelectorActionsDialog
        open
        title="Link actions"
        entries={[entry('internal:feed', 'Feed the dog', false), entry('ha:movie', 'Movie', true)]}
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByRole('heading', { name: /^Internal/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /^provider-homeassistant/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Movie/ }))
    fireEvent.click(screen.getAllByRole('button', { name: /Add 1 action/ })[0] as HTMLElement)
    expect(onConfirm).toHaveBeenCalledWith(['ha:movie'])
  })
})
