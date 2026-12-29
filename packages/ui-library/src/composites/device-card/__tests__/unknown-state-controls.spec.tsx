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
import { ConnectedAutomationCard, ConnectedScriptCard } from '../connected/ConnectedActionCards'
import { ConnectedDishwasherCard } from '../connected/ConnectedDishwasherCard'
import { ConnectedFanCard } from '../connected/ConnectedFanCard'
import { ConnectedHumidifierCard } from '../connected/ConnectedHumidifierCard'
import { ConnectedMediaCard } from '../connected/ConnectedMediaCard'
import { ConnectedPetFeederCard } from '../connected/ConnectedPetFeederCard'
import { ConnectedValveCard } from '../connected/ConnectedValveCard'
import { ConnectedWaterHeaterCard } from '../connected/ConnectedWaterHeaterCard'
import { ConnectedWorkloadCard } from '../connected/ConnectedWorkloadCard'
import { ConnectedVacuumCard } from '../connected/ConnectedRobotCard'
import { REQUEST_SETTLE_MS } from '../parts/confirm-request'

const fn = (): ReturnType<typeof vi.fn> => vi.fn().mockResolvedValue(undefined)

interface Hub {
  caps: Record<string, unknown>
  state: Record<string, unknown>
  role: string | null
  features: readonly string[]
  canImplement: boolean
  workloadOptions: unknown
}

const hub = vi.hoisted(
  (): Hub => ({
    caps: {},
    state: {},
    role: null,
    features: [],
    canImplement: true,
    workloadOptions: undefined,
  }),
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
  useWorkloadGetOptions: () => ({ data: hub.workloadOptions }),
  useFanPresetsGetPresets: () => ({ data: undefined }),
  useFanPresetsApplyPreset: () => ({ mutateAsync: vi.fn() }),
  useHeroLayoutGetHeroModel: () => ({ data: undefined, refetch: vi.fn() }),
}))
vi.mock('../../../hooks/use-capability-presence', () => ({
  useCapabilityPresence: () => 'absent',
}))
vi.mock('../connected/use-measurement-readings', () => ({
  useMeasurementReadings: () => ({ readings: [], open: null }),
}))
vi.mock('../../../contexts/device-quick-detail', () => ({
  useDeviceQuickDetailOpen: () => null,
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

/** Long enough for a question to settle, and short of what closes it. */
const settle = (): void => {
  act(() => {
    vi.advanceTimersByTime(REQUEST_SETTLE_MS + 1)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  hub.caps = {}
  hub.state = {}
  hub.role = null
  hub.features = []
  hub.canImplement = true
  hub.workloadOptions = undefined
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
  it('offers lock and unlock, confirms both, and does not say locked', async () => {
    const lock = fn()
    const unlock = fn()
    hub.caps = { lockControl: { lock, unlock } }
    render(<ConnectedLockCard deviceId={1} />)
    waitOut()
    expect(screen.queryByTestId('dc-state-unavailable')).toBeNull()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByText('Locked')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(lock).not.toHaveBeenCalled()
    settle()
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    await act(async () => {})
    expect(lock).toHaveBeenCalledWith({})
    fireEvent.click(screen.getByTestId('dc-lock-unlock'))
    expect(unlock).not.toHaveBeenCalled()
    settle()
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

describe('a lock drawn with an unknown state', () => {
  it('draws a faded outline with a question mark, not a closed padlock', () => {
    hub.caps = { lockControl: { lock: fn(), unlock: fn() } }
    const { container } = render(<ConnectedLockCard deviceId={1} />)
    waitOut()
    const drawing = container.querySelector('svg[data-look="unknown"]')
    expect(drawing).not.toBeNull()
    expect(drawing?.textContent).toBe('?')
    expect(container.querySelector('svg[data-look="locked"]')).toBeNull()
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
    settle()
    fireEvent.click(screen.getByTestId('dc-cover-open'))
    await act(async () => {})
    expect(open).toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-cover-close'))
    expect(close).not.toHaveBeenCalled()
    settle()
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

describe('the remaining actuating cards with an unknown state', () => {
  it('a fan offers on and off, no speed slider', () => {
    const setState = fn()
    hub.caps = { switch: { setState }, fanControl: { setPercentage: fn() } }
    render(<ConnectedFanCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByTestId('dc-fan-speed')).toBeNull()
    expect(screen.queryByTestId('dc-fan-power')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-fan-on'))
    expect(setState).toHaveBeenLastCalledWith({ on: true })
    fireEvent.click(screen.getByTestId('dc-fan-off'))
    expect(setState).toHaveBeenLastCalledWith({ on: false })
  })
  it('a humidifier offers on and off, no target', () => {
    const setOn = fn()
    hub.caps = { humidifier: { setOn, setTargetHumidity: fn(), setMode: fn() } }
    render(<ConnectedHumidifierCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByTestId('dc-humid-target')).toBeNull()
    expect(screen.queryByTestId('dc-humid-power')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-humid-on'))
    expect(setOn).toHaveBeenLastCalledWith({ on: true })
    fireEvent.click(screen.getByTestId('dc-humid-off'))
    expect(setOn).toHaveBeenLastCalledWith({ on: false })
  })
  it('a water heater offers only Turn off, no target and no on', () => {
    const setOperationMode = fn()
    hub.caps = { waterHeater: { setOperationMode, setTargetTemp: fn(), setAway: fn() } }
    render(<ConnectedWaterHeaterCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByTestId('dc-wh-target')).toBeNull()
    expect(screen.queryByTestId('dc-wh-away')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-wh-off'))
    expect(setOperationMode).toHaveBeenLastCalledWith({ mode: 'off' })
  })
  it('a media player keeps play, pause and power, and shows no level', () => {
    const play = fn()
    const turnOn = fn()
    const turnOff = fn()
    hub.caps = { mediaPlayer: { play, pause: fn(), turnOn, turnOff } }
    hub.features = [DeviceFeature.MediaPlayerPower, DeviceFeature.MediaPlayerVolumeStep]
    render(<ConnectedMediaCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    fireEvent.click(screen.getByTestId('dc-media-on'))
    expect(turnOn).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('dc-media-off'))
    expect(turnOff).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('dc-media-volume').textContent).toBe('—')
  })
  it('a dishwasher offers start without naming a program or a time left', () => {
    const start = fn()
    hub.caps = { dishwasher: { start, pause: fn(), resume: fn(), stop: fn(), setPower: fn() } }
    render(<ConnectedDishwasherCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByTestId('dc-appliance-program')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-appliance-start'))
    expect(start).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('dc-appliance-pause')).toBeTruthy()
    expect(screen.getByTestId('dc-appliance-on')).toBeTruthy()
  })
  it('a pet feeder keeps feed and invents no level or setting', () => {
    const feed = fn()
    hub.caps = { petFeeder: { feed, cancelFeed: fn(), setChildLock: fn() } }
    render(<ConnectedPetFeederCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.getByTestId('dc-feeder-bowl').textContent).toContain('—')
    expect(screen.queryByText('Low food')).toBeNull()
  })
  it('a script offers run and stop, and does not say never run', () => {
    const run = fn()
    const stop = fn()
    hub.caps = { scriptRunner: { run, stop } }
    render(<ConnectedScriptCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByText('never run')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-script-run'))
    expect(run).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('dc-script-stop'))
    expect(stop).toHaveBeenCalledTimes(1)
  })
  it('an automation offers enable and disable', () => {
    const enable = fn()
    const disable = fn()
    hub.caps = { automationControl: { enable, disable, trigger: fn() } }
    render(<ConnectedAutomationCard deviceId={1} />)
    waitOut()
    expect(screen.queryByText('Enabled')).toBeNull()
    expect(screen.queryByText('Disabled')).toBeNull()
    fireEvent.click(screen.getByTestId('dc-automation-enable'))
    expect(enable).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('dc-automation-disable'))
    expect(disable).toHaveBeenCalledTimes(1)
  })
  it('a workload draws as unknown, never stopped', () => {
    hub.caps = { workload: { start: fn(), stop: fn() } }
    render(<ConnectedWorkloadCard deviceId={1} />)
    waitOut()
    expect(screen.getByText('State unknown')).toBeTruthy()
    expect(screen.queryByText('Stopped')).toBeNull()
  })
})
