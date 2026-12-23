import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { BrightnessPanel } from '../brightness-panel'
const setBrightness = vi.fn()
let mockResult: { cap: unknown; slice: unknown; available: boolean; dev?: unknown }
/** The `switch` slice of the same device: `undefined` = not bound or not reported. */
let switchSlice: { on: boolean | null } | undefined
vi.mock('../../../hooks/use-device-capability', () => ({ useDeviceCapability: () => mockResult }))
vi.mock('../../../hooks/use-device-proxy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../hooks/use-device-proxy')>()),
  useDeviceStateSlice: (handle: unknown) => (handle === undefined ? undefined : switchSlice),
}))
const SWITCH_DEV = { switch: {}, state: { switch: {} } }
const trpc = {} as never
beforeEach(() => {
  setBrightness.mockReset()
  switchSlice = undefined
  mockResult = {
    cap: { setBrightness },
    slice: { level: 40, lastChangedAt: 0 },
    available: true,
  }
})
describe('BrightnessPanel', () => {
  it('renders a slider reflecting percentage and writes setBrightness on release', () => {
    render(<BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    const slider = screen.getByLabelText('Brightness') as HTMLInputElement
    expect(slider.value).toBe('40')
    fireEvent.change(slider, { target: { value: '75' } })
    expect(setBrightness).not.toHaveBeenCalled()
    fireEvent.pointerUp(slider)
    expect(setBrightness).toHaveBeenCalledTimes(1)
    expect(setBrightness).toHaveBeenCalledWith({ level: 75 })
  })
  it('keeps the thumb under the hand while dragging and until the hub answers (no snap back)', () => {
    const { rerender } = render(
      <BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />,
    )
    const slider = screen.getByLabelText('Brightness') as HTMLInputElement
    fireEvent.change(slider, { target: { value: '60' } })
    // A served update mid-drag (a poll still at the old level) does not pull the thumb back.
    mockResult = { ...mockResult, slice: { level: 41, lastChangedAt: 1 } }
    rerender(<BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    expect(slider.value).toBe('60')
    expect(screen.getByText('60%')).toBeTruthy()
    fireEvent.pointerUp(slider)
    expect(slider.value).toBe('60')
    // The hub serves the held value: the served slice takes over from there.
    mockResult = { ...mockResult, slice: { level: 60, lastChangedAt: 2 } }
    rerender(<BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    mockResult = { ...mockResult, slice: { level: 20, lastChangedAt: 3 } }
    rerender(<BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    expect(slider.value).toBe('20')
    expect(setBrightness).toHaveBeenCalledTimes(1)
  })
  const tone = (): string => screen.getByLabelText('Brightness').className
  it('a light that is off keeps its level in the muted tone, and the slider still sets it', () => {
    mockResult = { ...mockResult, dev: SWITCH_DEV }
    switchSlice = { on: false }
    render(<BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    const slider = screen.getByLabelText('Brightness') as HTMLInputElement
    expect(slider.value).toBe('40')
    expect(tone()).toContain('accent-foreground-subtle')
    expect(slider.disabled).toBe(false)
    fireEvent.change(slider, { target: { value: '75' } })
    fireEvent.pointerUp(slider)
    expect(setBrightness).toHaveBeenCalledWith({ level: 75 })
  })
  it('a light that is on, or whose switch has not reported, keeps the active tone', () => {
    mockResult = { ...mockResult, dev: SWITCH_DEV }
    switchSlice = { on: true }
    const { rerender } = render(
      <BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />,
    )
    expect(tone()).not.toContain('accent-foreground-subtle')
    switchSlice = { on: null }
    rerender(<BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    expect(tone()).not.toContain('accent-foreground-subtle')
    switchSlice = undefined
    rerender(<BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    expect(tone()).not.toContain('accent-foreground-subtle')
  })
  it('a dimmer with no switch keeps the active tone', () => {
    switchSlice = { on: false }
    render(<BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    expect(tone()).not.toContain('accent-foreground-subtle')
  })
  it('renders nothing when unbound', () => {
    mockResult = { cap: { setBrightness }, slice: undefined, available: false }
    const { container } = render(
      <BrightnessPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />,
    )
    expect(container.firstChild).toBeNull()
  })
})
