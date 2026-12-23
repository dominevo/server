import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../../../i18n/index'
import { BootProbeBanner } from '../BootProbeBanner'

describe('BootProbeBanner', () => {
  it('names the failure in a library alert and says it retries', () => {
    render(<BootProbeBanner error="probe timed out after 15000ms" onDismiss={vi.fn()} />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('probe timed out after 15000ms')
    expect(alert.textContent).toContain('Retrying in the background')
  })

  it('hands a dismiss click to the gate', () => {
    const onDismiss = vi.fn()
    render(<BootProbeBanner error="socket hang up" onDismiss={onDismiss} />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})
