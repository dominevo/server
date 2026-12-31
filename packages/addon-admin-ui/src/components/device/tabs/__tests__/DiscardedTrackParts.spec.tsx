/// <reference types="@testing-library/jest-dom" />
/**
 * A discarded track's badge and label actions (planning#1377).
 *
 * Disarm: render the actions for a non-labeller, and the first case fails; fire the label
 * without the click, and the second fails; drop the `×N` branch and the badge case fails.
 */
import type { DiscardInfo } from '@dominevo/types'
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DiscardBadge, DiscardLabelActions } from '../DiscardedTrackParts'

expect.extend(jestDomMatchers)

const BASE: DiscardInfo = {
  reason: 'scored-below-threshold',
  decidedAt: 1,
  notified: false,
  collapsedCount: 1,
  cell: '0:0',
  bestScore: 0.3,
  appliedMinConfidence: 0.4,
}

describe('DiscardBadge', () => {
  it('names the reason in words and shows the collapsed count only above one', () => {
    const { rerender } = render(<DiscardBadge discard={BASE} />)
    expect(screen.getByText('Unconfirmed · scored below the bar')).toBeInTheDocument()
    expect(screen.queryByText('×3')).not.toBeInTheDocument()
    rerender(<DiscardBadge discard={{ ...BASE, collapsedCount: 3 }} />)
    expect(screen.getByText('×3')).toBeInTheDocument()
  })

  it('falls back to the raw code for a reason it has no words for', () => {
    render(<DiscardBadge discard={{ ...BASE, reason: 'weird-new-code' }} />)
    expect(screen.getByText('Unconfirmed · weird-new-code')).toBeInTheDocument()
  })
})

describe('DiscardLabelActions', () => {
  it('renders nothing for a user without the labelling permission', () => {
    const { container } = render(
      <DiscardLabelActions discard={BASE} canLabel={false} busy={false} onLabel={() => {}} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('sends the chosen label, and null to clear a label already set', () => {
    const onLabel = vi.fn()
    const { rerender } = render(
      <DiscardLabelActions discard={BASE} canLabel busy={false} onLabel={onLabel} />,
    )
    expect(onLabel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'It was real' }))
    expect(onLabel).toHaveBeenLastCalledWith('was-real')
    fireEvent.click(screen.getByRole('button', { name: 'Correct discard' }))
    expect(onLabel).toHaveBeenLastCalledWith('correct-discard')
    expect(screen.queryByRole('button', { name: 'Clear label' })).not.toBeInTheDocument()

    rerender(
      <DiscardLabelActions
        discard={{ ...BASE, label: 'was-real', labelledAt: 5 }}
        canLabel
        busy={false}
        onLabel={onLabel}
      />,
    )
    expect(screen.getByText('Labelled: it was real')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear label' }))
    expect(onLabel).toHaveBeenLastCalledWith(null)
  })

  it.each([
    false,
    true,
  ])('ignores presses while saving and keeps the focus (compact: %s)', (compact) => {
    const onLabel = vi.fn()
    const actions = (busy: boolean) => (
      <DiscardLabelActions
        discard={{ ...BASE, label: 'was-real', labelledAt: 5 }}
        canLabel
        compact={compact}
        busy={busy}
        onLabel={onLabel}
      />
    )
    const { rerender } = render(actions(false))
    const pressed = screen.getByRole('button', { name: 'It was real' })
    pressed.focus()
    rerender(actions(true))
    expect(pressed).toHaveAttribute('aria-disabled', 'true')
    expect(pressed).toBeEnabled()
    expect(pressed).toHaveFocus()
    for (const button of screen.getAllByRole('button')) fireEvent.click(button)
    expect(onLabel).not.toHaveBeenCalled()
  })

  it.each([
    false,
    true,
  ])('moves the focus to the cleared label button once "Clear label" leaves (compact: %s)', (compact) => {
    const actions = (discard: DiscardInfo) => (
      <DiscardLabelActions
        discard={discard}
        canLabel
        compact={compact}
        busy={false}
        onLabel={() => {}}
      />
    )
    const { rerender } = render(actions({ ...BASE, label: 'correct-discard', labelledAt: 5 }))
    const clear = screen.getByRole('button', { name: 'Clear label' })
    clear.focus()
    fireEvent.click(clear)
    rerender(actions(BASE))
    expect(screen.getByRole('button', { name: 'Correct discard' })).toHaveFocus()
  })
})
