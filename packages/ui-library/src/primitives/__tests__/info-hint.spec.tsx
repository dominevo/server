// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { InfoHint } from '../info-hint'

const SENTENCE = 'Whole function follows this device.'

function setup() {
  render(
    <div>
      <InfoHint label="About this">{SENTENCE}</InfoHint>
      <p data-testid="elsewhere">elsewhere</p>
    </div>,
  )
  return {
    button: screen.getByRole('button', { name: 'About this' }),
    tip: screen.getByRole('tooltip', { hidden: true }),
  }
}

describe('InfoHint', () => {
  it('keeps the sentence in a closed tooltip, not in the layout', () => {
    const { tip } = setup()
    expect(tip.textContent).toBe(SENTENCE)
    expect(tip.className).toContain('hidden')
  })

  it('opens on keyboard focus and closes on blur', () => {
    const { button, tip } = setup()
    fireEvent.focus(button)
    expect(tip.className).not.toContain('hidden')
    fireEvent.blur(button)
    expect(tip.className).toContain('hidden')
  })

  it('opens on hover and closes when the pointer leaves', () => {
    const { button, tip } = setup()
    fireEvent.mouseEnter(button)
    expect(tip.className).not.toContain('hidden')
    fireEvent.mouseLeave(button)
    expect(tip.className).toContain('hidden')
  })

  it('a tap opens it, stays open through the emulated mouse events, and a second tap closes it', () => {
    const { button, tip } = setup()
    fireEvent.touchStart(button)
    fireEvent.mouseEnter(button)
    fireEvent.focus(button)
    fireEvent.click(button)
    expect(tip.className).not.toContain('hidden')
    fireEvent.touchStart(button)
    fireEvent.click(button)
    expect(tip.className).toContain('hidden')
  })

  it('a tap outside, or Escape, closes an opened tooltip', () => {
    const { button, tip } = setup()
    fireEvent.touchStart(button)
    fireEvent.click(button)
    expect(tip.className).not.toContain('hidden')
    fireEvent.touchStart(screen.getByTestId('elsewhere'))
    expect(tip.className).toContain('hidden')
    fireEvent.touchStart(button)
    fireEvent.click(button)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(tip.className).toContain('hidden')
  })
})
