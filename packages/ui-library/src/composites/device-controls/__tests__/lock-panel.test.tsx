import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { LockPanel } from '../lock-panel'
import { answer, ASKING } from './answer-question'
import { DeviceFeature } from '@dominevo/types'

const lock = vi.fn(() => Promise.resolve(undefined))
const unlock = vi.fn(() => Promise.resolve(undefined))
const open = vi.fn(() => Promise.resolve(undefined))
let mockResult: { cap: unknown; slice: unknown; available: boolean }
vi.mock('../../../hooks/use-device-capability', () => ({ useDeviceCapability: () => mockResult }))
const trpc = {} as never

beforeEach(() => {
  lock.mockReset()
  unlock.mockReset()
  open.mockReset()
  mockResult = {
    cap: { lock, unlock, open },
    slice: { state: 'locked', lastChangedAt: 0 },
    available: true,
  }
})

describe('LockPanel', () => {
  it('shows Unlock when locked, asks, and calls unlock', async () => {
    render(<LockPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />, ASKING)
    fireEvent.click(screen.getByLabelText('Unlock'))
    expect(unlock).not.toHaveBeenCalled()
    await answer('Unlock')
    expect(unlock).toHaveBeenCalledWith({})
  })
  it('shows Lock when unlocked, asks, and calls lock', async () => {
    mockResult = {
      cap: { lock, unlock, open },
      slice: { state: 'unlocked', lastChangedAt: 0 },
      available: true,
    }
    render(<LockPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />, ASKING)
    fireEvent.click(screen.getByLabelText('Lock'))
    expect(lock).not.toHaveBeenCalled()
    await answer('Lock')
    expect(lock).toHaveBeenCalledWith({})
  })
  it('renders nothing when unbound', () => {
    mockResult = { cap: { lock, unlock, open }, slice: undefined, available: false }
    const { container } = render(
      <LockPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />,
    )
    expect(container.firstChild).toBeNull()
  })
  it('does NOT show Open door button when LockOpen feature is absent', () => {
    render(<LockPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    expect(screen.queryByLabelText('Open door')).toBeNull()
  })
  it('does NOT show Open door button when features array is empty', () => {
    render(<LockPanel trpc={trpc} deviceId={1} features={[]} layout="full" />)
    expect(screen.queryByLabelText('Open door')).toBeNull()
  })
  it('shows Open door button when LockOpen feature is present (full layout)', () => {
    render(<LockPanel trpc={trpc} deviceId={1} features={[DeviceFeature.LockOpen]} layout="full" />)
    expect(screen.getByLabelText('Open door')).toBeDefined()
  })
  it('shows Open door button when LockOpen feature is present (compact layout)', () => {
    render(
      <LockPanel trpc={trpc} deviceId={1} features={[DeviceFeature.LockOpen]} layout="compact" />,
    )
    expect(screen.getByLabelText('Open door')).toBeDefined()
  })
  it('asks when Open door is clicked, and calls cap.open', async () => {
    render(
      <LockPanel trpc={trpc} deviceId={1} features={[DeviceFeature.LockOpen]} layout="full" />,
      ASKING,
    )
    fireEvent.click(screen.getByLabelText('Open door'))
    expect(open).not.toHaveBeenCalled()
    await answer('Open door')
    expect(open).toHaveBeenCalledWith({})
  })
  it('does not show Open door button when feature is present but unrelated features only', () => {
    render(
      <LockPanel
        trpc={trpc}
        deviceId={1}
        features={[DeviceFeature.CoverStoppable]}
        layout="full"
      />,
    )
    expect(screen.queryByLabelText('Open door')).toBeNull()
  })

  // What each of its commands asks, and what a double press does: `lock-alarm-row-confirm.test.tsx`.
  describe('compact (table inline)', () => {
    it('locking asks too: a no sends nothing', async () => {
      mockResult = {
        cap: { lock, unlock, open },
        slice: { state: 'unlocked', lastChangedAt: 0 },
        available: true,
      }
      render(<LockPanel trpc={trpc} deviceId={1} features={undefined} layout="compact" />, ASKING)
      fireEvent.click(screen.getByLabelText('Lock'))
      expect(lock).not.toHaveBeenCalled()
      await answer('Cancel')
      expect(lock).not.toHaveBeenCalled()
      fireEvent.click(screen.getByLabelText('Lock'))
      await answer('Lock')
      expect(lock).toHaveBeenCalledExactlyOnceWith({})
    })

    it('stops propagation so clicking unlock does not trigger the row', () => {
      const rowClick = vi.fn()
      render(
        <div onClick={rowClick}>
          <LockPanel trpc={trpc} deviceId={1} features={undefined} layout="compact" />
        </div>,
        ASKING,
      )
      fireEvent.click(screen.getByLabelText('Unlock'))
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(rowClick).not.toHaveBeenCalled()
    })
  })
})

describe('LockPanel door-open', () => {
  it('disables the Lock toggle with the reason and never calls lock', () => {
    mockResult = {
      cap: { lock, unlock, open },
      slice: { state: 'door-open', lastChangedAt: 0 },
      available: true,
    }
    render(<LockPanel trpc={trpc} deviceId={1} features={undefined} layout="full" />)
    const btn = screen.getByLabelText('Lock')
    expect(btn.hasAttribute('disabled')).toBe(true)
    expect(btn.getAttribute('title')).toBe('Close the door first')
    fireEvent.click(btn)
    expect(lock).not.toHaveBeenCalled()
  })
})
