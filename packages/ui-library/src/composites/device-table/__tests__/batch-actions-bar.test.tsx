// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import { DeviceBatchActionsBar } from '../batch-actions-bar'

function renderBar(count: number) {
  return render(
    <ConfirmDialogProvider>
      <DeviceBatchActionsBar
        selectedIds={new Set(Array.from({ length: count }, (_, i) => i + 1))}
        onClear={vi.fn()}
        remove={vi.fn()}
        disable={vi.fn()}
        enable={vi.fn()}
      />
    </ConfirmDialogProvider>,
  )
}

describe('DeviceBatchActionsBar compact menu', () => {
  it('renders nothing while the selection is empty', () => {
    const { container } = renderBar(0)
    expect(container.firstChild).toBeNull()
  })

  it('opens the same toolbar from an "Actions · N" trigger and closes on Escape', () => {
    renderBar(2)
    const trigger = screen.getByRole('button', { name: /actions · 2/i })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('button', { name: /disable/i }).length).toBeGreaterThan(0)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('opens a bottom sheet on a phone-width window', () => {
    const original = window.innerWidth
    window.innerWidth = 390
    try {
      renderBar(2)
      const trigger = screen.getByRole('button', { name: /actions · 2/i })
      fireEvent.click(trigger)
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      expect(screen.getByRole('dialog')).toBeTruthy()
    } finally {
      window.innerWidth = original
    }
  })
})
