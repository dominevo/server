import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FanInlineControl } from '../panel-controls'
import { LawnMowerInlineControl } from '../lawn-mower-control'

// A list row is ONE line with the minimum essential control (planning#948): below `sm` the
// fan keeps its switch and the mower its Mow button; the rest carries `hidden` / `max-sm:hidden`.
vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: () => ({
    cap: {
      setPercentage: vi.fn(),
      setPreset: vi.fn(),
      setState: vi.fn(),
      startMowing: vi.fn(),
      pause: vi.fn(),
      dock: vi.fn(),
    },
    slice: {
      on: true,
      speed: 50,
      preset: 'auto',
      availablePresets: ['auto'],
      activity: 'mowing',
      batteryLevel: 89,
    },
    available: true,
  }),
}))

const trpc = {} as never

describe('inline controls on a phone row', () => {
  it('fan: the speed and mode controls sit in a sm-and-up wrapper, never on the phone line', () => {
    render(<FanInlineControl trpc={trpc} deviceId={1} features={['fan-speed', 'fan-preset']} />)
    const speed = screen.getByLabelText('Fan speed')
    expect(speed.closest('span.hidden.sm\\:inline-flex')).not.toBeNull()
  })

  it('mower: Mow stays, pause, dock and the battery are hidden below sm', () => {
    render(<LawnMowerInlineControl trpc={trpc} deviceId={1} features={[]} />)
    expect(screen.getByLabelText('Mow').className).not.toContain('max-sm:hidden')
    expect(screen.getByLabelText('Pause').className).toContain('max-sm:hidden')
    expect(screen.getByLabelText('Dock').className).toContain('max-sm:hidden')
    expect(screen.getByText('89%').closest('span.max-sm\\:hidden')).not.toBeNull()
  })
})
