// @vitest-environment jsdom
/**
 * A card whose capability is bound but whose state is unknown keeps its
 * commands (planning#1465): after the first-push wait it is drawn with the
 * state shown as unknown, both directions offered, and nothing invented.
 */
import { DeviceFeature, DeviceRole, DeviceType } from '@dominevo/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { plugFixtures } from '../__fixtures__/plug'
import { CARD_FIRST_PUSH_MS } from '../connected/CardStateShell'
import { ConnectedAlarmCard } from '../connected/ConnectedAlarmCard'
import { ConnectedClimateCard } from '../connected/ConnectedClimateCard'
import { ConnectedCoverCard } from '../connected/ConnectedCoverCard'
import { ConnectedLightCard } from '../connected/ConnectedLightCard'
import { ConnectedLockCard } from '../connected/ConnectedLockCard'
import { ConnectedPlugCard } from '../connected/ConnectedPlugCard'
import { ConnectedValveCard } from '../connected/ConnectedValveCard'
import { ConnectedVacuumCard } from '../connected/ConnectedRobotCard'

const fn = (): ReturnType<typeof vi.fn> => vi.fn().mockResolvedValue(undefined)

interface Hub {
  caps: Record<string, unknown>
  state: Record<string, unknown>
  role: string | null
  features: readonly string[]
  canImplement: boolean
}

const hub = vi.hoisted(
  (): Hub => ({ caps: {}, state: {}, role: null, features: [], canImplement: true }),
)

vi.mock('../../../contexts/system-context', () => ({
  useTrpcClient: () => ({}),
  useOptionalSystem: () => null,
}))
vi.mock('../connected/use-power-cycle', () => ({
  usePowerCycle: () => ({ declared: false, onPowerCycle: () => undefined }),
}))
vi.mock('../../../hooks/use-lock-door-sensor', () => ({ useLockDoorSensor: () => null }))
vi.mock('../../../generated/system-hooks', () => ({
  useDeviceManagerGetDevice: () => ({ data: { role: hub.role } }),
}))
vi.mock('../../../hooks/use-device-proxy', () => ({
  useDeviceProxy: () => ({ ...hub.caps, state: hub.state }),
  useDeviceStateSlice: (slice: unknown) => slice,
}))
vi.mock('../connected/use-card-common', async () => {
  const { useCommandNotice } = await import('../connected/use-command-notice')
  return {
    useCardCommon: () => {
      const { notice, fail, succeed } = useCommandNotice()
      const common = plugFixtures(0)[0]?.model.common
      if (common === undefined) throw new Error('no plug fixture')
      return {
        common: {
          ...common,
          power: null,
          consumables: null,
          supply: null,
          remote: null,
          battery: null,
          notice,
        },
        actions: {},
        deviceType: DeviceType.Lock,
        role: hub.role,
        features: hub.features,
        implements: (): boolean => hub.canImplement,
        fail,
        succeed,
      }
    },
  }
})

const waitOut = (): void => {
  act(() => {
    vi.advanceTimersByTime(CARD_FIRST_PUSH_MS + 1)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  hub.caps = {}
  hub.state = {}
  hub.role = null
  hub.features = []
  hub.canImplement = true
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('while the first state push is awaited', () => {
  it('draws the skeleton, never the controls', () => {
    hub.caps = { lockControl: { lock: fn(), unlock: fn() } }
    render(<ConnectedLockCard deviceId={1} />)
    expect(screen.getByTestId('dc-state-loading')).toBeTruthy()
    expect(screen.queryByTestId('dc-lock-unlock')).toBeNull()
  })
})

describe('a read-only viewer or an unbound capability', () => {
  it('keeps the unavailable card for a viewer who may not actuate', () => {
    hub.caps = { lockControl: { lock: fn(), unlock: fn() } }
    render(<ConnectedLockCard deviceId={1} canActuate={false} />)
    waitOut()
    expect(screen.getByTestId('dc-state-unavailable')).toBeTruthy()
  })
  it('keeps the unavailable card when the capability is not bound', () => {
    render(<ConnectedLockCard deviceId={1} />)
    expect(screen.getByTestId('dc-state-unavailable')).toBeTruthy()
  })
})

describe('a lock with an unknown state', () => {
  it('offers lock and unlock, confirms the unlock, and does not say locked', async () => {
    const lock = fn()
    const unlock = fn()
    hub.caps = { lockControl: { lock, unlock } }
    render(<ConnectedLockCard deviceId={1} />)
    waitOut()
    expect(screen.queryByTestId('dc-state-unavailable')).toBeNull()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByText('Locked')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(lock).toHaveBeenCalledWith({})
    fireEvent.click(screen.getByTestId('dc-lock-unlock'))
    expect(unlock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-lock-unlock'))
    expect(unlock).toHaveBeenCalledWith({})
  })
  it('offers only the methods the device implements', () => {
    hub.canImplement = false
    hub.caps = { lockControl: { lock: fn(), unlock: fn() } }
    render(<ConnectedLockCard deviceId={1} />)
    waitOut()
    expect(screen.queryByTestId('dc-lock-lock')).toBeNull()
    expect(screen.queryByTestId('dc-lock-unlock')).toBeNull()
  })
})

describe('a cover with an unknown state', () => {
  it('offers open, stop and close with no slider, and a garage confirms both', async () => {
    const open = fn()
    const close = fn()
    hub.role = DeviceRole.CoverGarage
    hub.features = [DeviceFeature.CoverPositionable]
    hub.caps = { cover: { open, close, stop: fn(), setPosition: fn() } }
    render(<ConnectedCoverCard deviceId={1} />)
    waitOut()
    expect(screen.queryByTestId('dc-cover-position')).toBeNull()
    expect(screen.queryByText('Closed')).toBeNull()
    expect(screen.getByTestId('dc-cover-stop')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dc-cover-open'))
    expect(open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-cover-open'))
    await act(async () => {})
    expect(open).toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-cover-close'))
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-cover-close'))
    await act(async () => {})
    expect(close).toHaveBeenCalled()
  })
  it('draws no tilt stepper without a tilt value', () => {
    hub.features = [DeviceFeature.CoverTilt]
    hub.caps = { cover: { open: fn(), close: fn(), setTiltPosition: fn() } }
    render(<ConnectedCoverCard deviceId={1} />)
    waitOut()
    expect(screen.queryByTestId('dc-cover-slats-open')).toBeNull()
  })
})

describe('an alarm panel with an unknown state', () => {
  it('offers Disarmed and every arm mode with none lit', () => {
    hub.caps = { alarmPanel: { arm: fn(), disarm: fn() } }
    render(<ConnectedAlarmCard deviceId={1} />)
    waitOut()
    expect(screen.getByRole('radio', { name: 'Disarmed' }).getAttribute('aria-checked')).toBe(
      'false',
    )
    expect(screen.getByRole('radio', { name: 'Away' })).toBeTruthy()
    expect(screen.getByText('State unknown')).toBeTruthy()
  })
  it('confirms the disarm like the known state does', () => {
    hub.caps = { alarmPanel: { arm: fn(), disarm: fn() } }
    render(<ConnectedAlarmCard deviceId={1} />)
    waitOut()
    fireEvent.click(screen.getByRole('radio', { name: 'Disarmed' }))
    expect(screen.getByTestId('dc-alarm-code')).toBeTruthy()
  })
})

describe('a switch-driven card with an unknown state', () => {
  it('a plug offers on and off, never a toggle', () => {
    const setState = fn()
    hub.caps = { switch: { setState } }
    render(<ConnectedPlugCard deviceId={1} />)
    waitOut()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.getByText('State unknown')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dc-plug-on'))
    expect(setState).toHaveBeenLastCalledWith({ on: true })
    fireEvent.click(screen.getByTestId('dc-plug-off'))
    expect(setState).toHaveBeenLastCalledWith({ on: false })
  })
  it('a light offers on and off and no brightness slider', () => {
    const setState = fn()
    hub.caps = { switch: { setState }, brightness: { setBrightness: fn() } }
    render(<ConnectedLightCard deviceId={1} />)
    waitOut()
    expect(screen.queryByTestId('dc-light-brightness')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-light-on'))
    expect(setState).toHaveBeenLastCalledWith({ on: true })
    fireEvent.click(screen.getByTestId('dc-light-off'))
    expect(setState).toHaveBeenLastCalledWith({ on: false })
  })
  it('a slice that reports its state as null counts as unknown', () => {
    hub.caps = { switch: { setState: fn() } }
    hub.state = { switch: { on: null, lastChangedAt: 0 } }
    render(<ConnectedPlugCard deviceId={1} />)
    waitOut()
    expect(screen.getByTestId('dc-plug-on')).toBeTruthy()
  })
})

describe('a climate device with an unknown state', () => {
  it('offers turn on and turn off and draws no setpoint', () => {
    const setMode = fn()
    hub.caps = { climateControl: { setMode, setTarget: fn() } }
    render(<ConnectedClimateCard deviceId={1} />)
    waitOut()
    expect(screen.queryByTestId('dc-climate-centre-target')).toBeNull()
    expect(screen.getByTestId('dc-climate-off')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dc-climate-off'))
    expect(setMode).toHaveBeenCalledWith({ mode: 'off' })
    expect(screen.getByTestId('dc-climate-on')).toBeTruthy()
  })
})

describe('a vacuum with an unknown state', () => {
  it('offers start and base together, and says nothing about docked', () => {
    const start = fn()
    const returnToBase = fn()
    hub.caps = { vacuumControl: { start, pause: fn(), returnToBase, stop: fn(), locate: fn() } }
    render(<ConnectedVacuumCard deviceId={1} />)
    waitOut()
    expect(screen.queryByText('Docked')).toBeNull()
    expect(screen.getByText('State unknown')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dc-robot-go'))
    expect(start).toHaveBeenCalled()
    const dock = screen.getByTestId('dc-robot-dock') as HTMLButtonElement
    expect(dock.disabled).toBe(false)
    fireEvent.click(dock)
    expect(returnToBase).toHaveBeenCalled()
  })
})

describe('a valve with an unknown state', () => {
  it('offers open, stop and close, no position slider, and does not say closed', () => {
    const open = fn()
    const close = fn()
    hub.caps = { valve: { open, close, stop: fn(), setPosition: fn() } }
    hub.features = [DeviceFeature.ValvePositionable]
    render(<ConnectedValveCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByText('Closed')).toBeNull()
    expect(screen.queryByTestId('dc-valve-position')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-valve-open'))
    expect(open).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('dc-valve-close')).toBeTruthy()
    expect(screen.getByTestId('dc-valve-stop')).toBeTruthy()
  })
})
