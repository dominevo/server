/** An icon-only button names itself on hover: its accessible label is also its tooltip. */
import { render, screen } from '@testing-library/react'
import { Trash2 } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { IconButton } from './icon-button'

describe('IconButton', () => {
  it('shows its aria-label as the native tooltip', () => {
    render(<IconButton icon={Trash2} aria-label="Remove" />)
    expect(screen.getByRole('button', { name: 'Remove' }).getAttribute('title')).toBe('Remove')
  })

  it('keeps an explicit title', () => {
    render(<IconButton icon={Trash2} aria-label="Remove" title="Remove this row" />)
    expect(screen.getByRole('button', { name: 'Remove' }).getAttribute('title')).toBe(
      'Remove this row',
    )
  })
})
