/** The whole card of a device in a widget: what it is drawn from, and what it asks (planning#1695). */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import {
  AlarmCard,
  ConfirmDialogProvider,
  type ConnectedCardRead,
  type ConnectedDeviceCardProps,
  CoverCard,
  LockCard,
} from '@dominevo/ui-library'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { alarmFixtures } from '../../../../../../ui-library/src/composites/device-card/__fixtures__/alarm'
import { coverFixtures } from '../../../../../../ui-library/src/composites/device-card/__fixtures__/cover'
import { lockFixtures } from '../../../../../../ui-library/src/composites/device-card/__fixtures__/lock'
import '../../../../i18n'
import { alarmOff, dimmerOn, garage, thermostat } from '../../../__fixtures__/controls'
import { widget } from '../../../__fixtures__/documents'
import { lockLocked, offline, tile as tileOf } from '../../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../../data/page-tiles'
import type { DeviceDetailViewProps } from '../../../detail/DeviceDetailView'
import { WidgetCell } from '../../WidgetCell'
import { settlePrompt } from '../../../../../../ui-library/src/composites/device-card/__tests__/settle-prompt'

const hub = vi.hoisted(() => ({
  isAdmin: true,
  kind: 'light',
  card: vi.fn(),
  drawn: vi.fn(),
  sent: vi.fn(),
}))
vi.mock('../../../../contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'one', isAdmin: hub.isAdmin } }),
}))
vi.mock('../../../detail/DeviceDetailView', () => ({
  DeviceDetailView: ({ callerId, deviceId }: DeviceDetailViewProps) => (
    <p>{`detail ${deviceId} for ${callerId}`}</p>
  ),
}))
// Its own form has a spec of its own.
vi.mock('../complete/CompleteForm', () => ({ CompleteForm: () => <p>own form</p> }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
  useConnectedCard: (): ConnectedCardRead => hub.card(),
  // What it reads is the library's; the scenes under it are the real ones.
  ConnectedDeviceCard: (props: ConnectedDeviceCardProps) => {
    hub.drawn(props)
    return <Scene kind={props.kind} />
  },
}))

const send = (name: string) => (): void => hub.sent(name)

function firstOf<T>(list: readonly T[], wanted: (one: T) => boolean): T {
  const found = list.find(wanted)
  if (!found) throw new Error('no such fixture')
  return found
}

function Scene({ kind }: { readonly kind: string }) {
  if (kind === 'lock') {
    const { model } = firstOf(lockFixtures(), ({ id }) => id === 'lock-locked')
    return (
      <LockCard
        model={{ ...model, activity: 'unlocked' }}
        actions={{ onLock: send('lock'), onUnlock: send('unlock'), onOpen: send('open') }}
      />
    )
  }
  if (kind === 'alarm') {
    const { model } = firstOf(alarmFixtures(), ({ id }) => id === 'alarm-disarmed')
    return (
      <AlarmCard
        model={{ ...model, codeRequired: false }}
        actions={{ onArm: send('arm'), onDisarm: send('disarm') }}
      />
    )
  }
  if (kind === 'cover') {
    const { model } = firstOf(coverFixtures(), (one) => one.model.spec.secure)
    return (
      <CoverCard
        model={model}
        actions={{
          onOpen: send('open'),
          onClose: send('close'),
          onStop: send('stop'),
          onPosition: send('position'),
          onTilt: send('tilt'),
        }}
      />
    )
  }
  return <p>{`card ${kind}`}</p>
}

const card = (over: Partial<DashboardWidget> = {}): DashboardWidget => ({
  ...widget('card0001', 'device-card', [1]),
  ...over,
})
/** The same device in the "Complete" style. */
const FULL: DashboardWidget = {
  ...widget('tile0001', 'device-tile', [1]),
  look: { style: 'full' },
}

function draw(tile: DeviceTile, kind: string, one: DashboardWidget = card()): void {
  hub.card.mockReturnValue({ status: 'ok', kind })
  const nothing = (): void => undefined
  const page: PageTiles = {
    tileOf: () => ({ status: 'ok', tile }),
    stale: false,
    connected: true,
    reload: nothing,
    replace: nothing,
    settle: nothing,
  }
  render(
    <ConfirmDialogProvider>
      <PageTilesContext.Provider value={page}>
        <WidgetCell widget={one} size={{ w: 4, h: 5 }} />
      </PageTilesContext.Provider>
    </ConfirmDialogProvider>,
  )
}

beforeEach(() => {
  hub.isAdmin = true
  for (const one of [hub.card, hub.drawn, hub.sent]) one.mockReset()
})
afterEach(cleanup)

describe('the complete style', () => {
  it('is the card of the device page, under the name of the widget', () => {
    draw(dimmerOn(1), 'light')
    expect(screen.getByText('card light')).toBeTruthy()
    expect(hub.drawn.mock.lastCall?.[0]).toMatchObject({ kind: 'light', deviceId: 1 })
    expect(screen.getByRole('heading', { name: 'Lamp' })).toBeTruthy()
    cleanup()
    draw(dimmerOn(1), 'light', card({ look: { title: 'hidden' } }))
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('says that a device is away, over the last thing it said', () => {
    draw(offline(1), 'light')
    expect(screen.getByText('card light')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe(
      'Not reachable: what you see is what it last said',
    )
    cleanup()
    draw(dimmerOn(1), 'light')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows who may not read the card the detail, and reads nothing of the card for them', () => {
    hub.isAdmin = false
    for (const one of [card(), FULL]) {
      draw(dimmerOn(1), 'light', one)
      expect(screen.getByText('detail 1 for one')).toBeTruthy()
      cleanup()
    }
    expect(hub.card).not.toHaveBeenCalled()
  })
})

describe('a device with commands its own form does not have keeps the whole card', () => {
  it.each([
    'workload',
    'gateway',
    'notifier',
    'pet-feeder',
    'pet-fountain',
  ] as const)('a %s', (kind) => {
    draw(tileOf(1, { kind, role: kind }), kind, FULL)
    expect(screen.getByText(`card ${kind}`)).toBeTruthy()
    expect(screen.queryByText('own form')).toBeNull()
  })

  it('and it is the card of the device that is drawn, for one in a container', () => {
    const feeder = tileOf(7, { kind: 'pet-feeder', role: 'feeder' })
    draw(feeder, 'pet-feeder', FULL)
    expect(hub.drawn.mock.lastCall?.[0]).toMatchObject({ deviceId: 7 })
  })

  it('a thermostat between a low and a high one, and not one with a single target', () => {
    const one = thermostat(1, 'heating')
    const between: DeviceTile = {
      ...one,
      thermal: { current: 21, target: null, targetRange: { low: 19, high: 24 }, unit: '°C' },
    }
    draw(between, 'climate', FULL)
    expect(screen.getByText('card climate')).toBeTruthy()
    cleanup()
    draw(one, 'climate', FULL)
    expect(screen.getByText('own form')).toBeTruthy()
  })

  it('every other one has its own form', () => {
    for (const tile of [dimmerOn(1), lockLocked(1), alarmOff(1), garage(1)]) {
      draw(tile, 'light', FULL)
      expect(screen.getByText('own form')).toBeTruthy()
      cleanup()
    }
  })
})

describe('what lets somebody in, or guards the house, asks before it acts', () => {
  it('locking', () => {
    draw(lockLocked(1), 'lock')
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(hub.sent).not.toHaveBeenCalled()
    settlePrompt()
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(hub.sent).toHaveBeenCalledWith('lock')
  })

  it('arming', () => {
    draw(alarmOff(1), 'alarm')
    fireEvent.click(screen.getByRole('radio', { name: 'Away' }))
    expect(hub.sent).not.toHaveBeenCalled()
    settlePrompt()
    fireEvent.click(screen.getByTestId('dc-alarm-confirm'))
    expect(hub.sent).toHaveBeenCalledWith('arm')
  })

  it('a garage', () => {
    draw(garage(1), 'cover')
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(hub.sent).not.toHaveBeenCalled()
    settlePrompt()
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(hub.sent).toHaveBeenCalledTimes(1)
  })
})
