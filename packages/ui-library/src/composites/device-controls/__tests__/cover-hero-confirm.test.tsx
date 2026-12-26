// @vitest-environment jsdom
/** planning#1422: the fallback cover hero and the cover panel ask what the device card asks. */
import { DeviceFeature, DeviceRole } from '@dominevo/types'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  confirm: vi.fn(async () => true),
  open: vi.fn(),
  close: vi.fn(),
  stop: vi.fn(),
  setPosition: vi.fn(),
  setTiltPosition: vi.fn(),
}))
vi.mock('../../confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../confirm-dialog')>()),
  useConfirmIfAvailable: () => h.confirm,
}))
vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: () => ({
    cap: h,
    slice: { state: 'open', position: 40, tiltPosition: 30, lastChangedAt: 0 },
    available: true,
    online: true,
  }),
}))

import type { UseDeviceProxyTrpc } from '../../../hooks/use-device-proxy'
import { CoverHeroCard } from '../cover-hero-card'
import { CoverPanel } from '../cover-panel'

const trpc: UseDeviceProxyTrpc = {
  deviceManager: { getBindings: { query: () => Promise.reject(new Error('not used')) } },
}
const FEATURES = [DeviceFeature.CoverPositionable, DeviceFeature.CoverTilt]
const slider = (name: string): HTMLInputElement => {
  const found = screen.getAllByLabelText(name).find((e) => e instanceof HTMLInputElement)
  if (!(found instanceof HTMLInputElement)) throw new Error(`no ${name} slider`)
  return found
}
const slide = (name: string, value: string): void => {
  fireEvent.change(slider(name), { target: { value } })
  fireEvent.pointerUp(slider(name))
}

beforeEach(() => {
  vi.clearAllMocks()
  h.confirm.mockImplementation(async () => true)
})

describe('CoverHeroCard', () => {
  const show = (role?: string | null): void => {
    render(<CoverHeroCard trpc={trpc} deviceId={1} role={role} features={FEATURES} />)
  }

  it('a gate asks before it opens, closes, takes a position or tilts', async () => {
    show(DeviceRole.CoverGate)
    fireEvent.click(screen.getByLabelText('Open'))
    fireEvent.click(screen.getByLabelText('Close'))
    slide('Position', '80')
    slide('Tilt position', '70')
    expect(h.confirm).toHaveBeenCalledTimes(4)
    expect(h.open).not.toHaveBeenCalled()
    expect(h.setPosition).not.toHaveBeenCalled()
    await waitFor(() => expect(h.setTiltPosition).toHaveBeenCalledWith({ tiltPosition: 70 }))
    expect(h.open).toHaveBeenCalledOnce()
    expect(h.close).toHaveBeenCalledOnce()
    expect(h.setPosition).toHaveBeenCalledWith({ position: 80 })
  })

  it('a no sends nothing, and the slider shows the real position again', async () => {
    h.confirm.mockResolvedValueOnce(false)
    show(DeviceRole.CoverGarage)
    slide('Position', '80')
    expect(slider('Position').value).toBe('80')
    await waitFor(() => expect(slider('Position').value).toBe('40'))
    expect(h.setPosition).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText('Stop'))
    expect(h.stop).toHaveBeenCalledOnce()
    expect(h.confirm).toHaveBeenCalledOnce()
  })

  it('a role nobody passed counts as one that asks; no role is an ordinary cover', () => {
    show()
    fireEvent.click(screen.getByLabelText('Open'))
    expect(h.open).not.toHaveBeenCalled()
  })

  it('an ordinary cover moves at once', () => {
    show(null)
    fireEvent.click(screen.getByLabelText('Open'))
    expect(h.open).toHaveBeenCalledOnce()
    expect(h.confirm).not.toHaveBeenCalled()
  })
})

describe('CoverPanel', () => {
  it('a door asks before it opens or takes a position; Stop does not', async () => {
    render(
      <CoverPanel
        trpc={trpc}
        deviceId={1}
        role={DeviceRole.CoverDoor}
        features={FEATURES}
        layout="full"
      />,
    )
    fireEvent.click(screen.getByLabelText('Open'))
    slide('Position', '80')
    expect(h.open).not.toHaveBeenCalled()
    expect(h.setPosition).not.toHaveBeenCalled()
    await waitFor(() => expect(h.setPosition).toHaveBeenCalledWith({ position: 80 }))
    expect(h.open).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByLabelText('Stop'))
    expect(h.confirm).toHaveBeenCalledTimes(2)
  })
})
