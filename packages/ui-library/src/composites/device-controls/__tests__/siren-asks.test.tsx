// @vitest-environment jsdom
/** Every row control that makes a siren sound asks first; what silences it does not (planning#1422). */
import { DeviceRole, DeviceType } from '@dominevo/types'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmDialogProvider } from '../../confirm-dialog'
import { SwitchPanel } from '../switch-panel'
import { TimedRunRowControl } from '../timed-run-row-control'

const runFor = vi.fn()
const cancel = vi.fn()
const setState = vi.fn()
const hub = vi.hoisted(() => ({ slice: undefined as unknown }))

vi.mock('../../../hooks/use-device-capability', () => ({
  useDeviceCapability: () => ({
    cap: { runFor, cancel, setSettings: vi.fn(), setState },
    slice: hub.slice,
    available: true,
    online: true,
  }),
}))
vi.mock('../../../hooks/use-device-command', () => ({
  useDeviceCommand: () => (command: () => unknown) => command(),
}))
vi.mock('../use-unknown-state', async (original) => ({
  ...(await original<typeof import('../use-unknown-state')>()),
  useControlState: () => 'known',
}))

const trpc = {} as never
const quickRun = { duration: 30, unit: 's' }
const SIRENS = [
  ['by its type, with no role', DeviceType.Siren, null],
  ['by its role, on a relay', DeviceType.Switch, DeviceRole.Siren],
] as const

beforeEach(() => {
  vi.clearAllMocks()
  runFor.mockResolvedValue({ ok: true, activeUntil: 1 })
  setState.mockResolvedValue(undefined)
})
afterEach(cleanup)

const shown = (node: ReactElement): void => {
  render(<ConfirmDialogProvider>{node}</ConfirmDialogProvider>)
}
const press = async (button: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(button)
  })
}
const answer = (word: RegExp): Promise<void> =>
  press(within(screen.getByRole('dialog')).getByRole('button', { name: word }))

describe.each(SIRENS)('a siren %s', (_how, type, role) => {
  const timer = (
    <TimedRunRowControl
      trpc={trpc}
      deviceId={7}
      deviceType={type}
      deviceRole={role}
      deviceName="Horn"
    />
  )
  const power = (
    <SwitchPanel
      trpc={trpc}
      deviceId={7}
      type={type}
      role={role}
      name="Horn"
      features={undefined}
      layout="compact"
    />
  )

  it('the timer runs only after a yes', async () => {
    hub.slice = { activeUntil: null, requestedBy: null, quickRun }
    shown(timer)
    await press(screen.getByTestId('timed-run-run'))
    expect(screen.getByRole('dialog').textContent).toContain('Horn')
    expect(runFor).not.toHaveBeenCalled()
    await answer(/cancel/i)
    expect(runFor).not.toHaveBeenCalled()
    await press(screen.getByTestId('timed-run-run'))
    await answer(/^run$/i)
    expect(runFor).toHaveBeenCalledTimes(1)
  })

  it('stopping the timer asks nothing', async () => {
    hub.slice = { activeUntil: Date.now() + 20_000, requestedBy: null, quickRun }
    shown(timer)
    await press(screen.getByTestId('timed-run-stop'))
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('turning it on asks, turning it off does not', async () => {
    hub.slice = { on: false, lastChangedAt: 1 }
    shown(power)
    await press(screen.getByTitle('Turn on'))
    expect(setState).not.toHaveBeenCalled()
    await answer(/^turn on$/i)
    expect(setState).toHaveBeenCalledWith({ on: true })
    cleanup()
    setState.mockClear()
    hub.slice = { on: true, lastChangedAt: 1 }
    shown(power)
    await press(screen.getByTitle('Turn off'))
    expect(setState).toHaveBeenCalledWith({ on: false })
  })

  it('an unknown power: On asks, Off does not', async () => {
    hub.slice = { on: null, lastChangedAt: 0 }
    shown(power)
    await press(screen.getByTestId('switch-panel-on'))
    expect(setState).not.toHaveBeenCalled()
    await answer(/cancel/i)
    await press(screen.getByTestId('switch-panel-off'))
    expect(setState).toHaveBeenCalledWith({ on: false })
  })

  it('where nothing can ask, it is not sounded', async () => {
    hub.slice = { activeUntil: null, requestedBy: null, quickRun }
    render(timer)
    expect(screen.getByTestId('timed-run-run')).toHaveProperty('disabled', true)
    cleanup()
    hub.slice = { on: false, lastChangedAt: 1 }
    render(power)
    expect(screen.getByTitle('Turn on')).toHaveProperty('disabled', true)
  })
})

it('an ordinary switch turns on and runs at once', async () => {
  hub.slice = { on: false, lastChangedAt: 1 }
  shown(
    <SwitchPanel
      trpc={trpc}
      deviceId={7}
      type={DeviceType.Switch}
      role={null}
      features={undefined}
      layout="compact"
    />,
  )
  await press(screen.getByTitle('Turn on'))
  expect(setState).toHaveBeenCalledWith({ on: true })
})
