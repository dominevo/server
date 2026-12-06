// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Progress } from '../progress'

describe('Progress', () => {
  it('reports a determinate value and sizes the fill to it', () => {
    render(<Progress value={42.4} label="Downloading" showValue />)
    const bar = screen.getByRole('progressbar')
    expect(bar.getAttribute('aria-valuenow')).toBe('42')
    expect(bar.getAttribute('aria-label')).toBe('Downloading')
    expect(screen.getByText('42%')).toBeTruthy()
    expect(screen.getByTestId('progress-fill').style.width).toBe('42.4%')
  })

  it('clamps to 0..100', () => {
    const { rerender } = render(<Progress value={180} />)
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100')
    rerender(<Progress value={-5} />)
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0')
  })

  it('is indeterminate without a value: no aria-valuenow, no percentage', () => {
    render(<Progress label="Working" showValue />)
    const bar = screen.getByRole('progressbar')
    expect(bar.hasAttribute('aria-valuenow')).toBe(false)
    expect(screen.queryByText(/%/)).toBeNull()
    expect(screen.getByTestId('progress-fill').className).toContain('animate-pulse')
  })

  it('tones the fill with a theme token', () => {
    render(<Progress value={10} tone="danger" />)
    expect(screen.getByTestId('progress-fill').className).toContain('bg-danger')
  })

  it('stacks a trail segment after the fill, never past 100 in total', () => {
    render(<Progress value={30} trail={90} />)
    expect(screen.getByTestId('progress-fill').style.width).toBe('30%')
    expect(screen.getByTestId('progress-trail').style.width).toBe('70%')
  })

  it('draws no trail without one, or while the value is unknown', () => {
    const { rerender } = render(<Progress value={30} />)
    expect(screen.queryByTestId('progress-trail')).toBeNull()
    rerender(<Progress value={null} trail={20} />)
    expect(screen.queryByTestId('progress-trail')).toBeNull()
  })
})
