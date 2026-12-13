// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../dialog'

describe('DialogContent inline', () => {
  it('is open in the flow and never goes through showModal', () => {
    const showModal = vi.fn()
    HTMLDialogElement.prototype.showModal = showModal
    render(
      <Dialog open={false}>
        <DialogContent inline>
          <DialogHeader>
            <DialogTitle>Inline title</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    )
    const dialog = screen.getByText('Inline title').closest('dialog')
    expect(dialog?.hasAttribute('open')).toBe(true)
    expect(showModal).not.toHaveBeenCalled()
  })
})
