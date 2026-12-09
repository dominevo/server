// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { InfoHint } from '../info-hint'

describe('InfoHint', () => {
  it('carries the sentence in a tooltip behind an info button, not in the layout', () => {
    render(<InfoHint label="About this">Whole function follows this device.</InfoHint>)
    const button = screen.getByRole('button', { name: 'About this' })
    const tip = screen.getByRole('tooltip', { hidden: true })
    expect(tip.textContent).toBe('Whole function follows this device.')
    expect(tip.className).toContain('hidden')
    fireEvent.focus(button)
  })
})
