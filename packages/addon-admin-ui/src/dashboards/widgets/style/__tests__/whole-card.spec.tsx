/** The "Complete" style: the card of the device page, in a tile (planning#1695). */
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
import { alarmOff, dimmerOn, garage } from '../../../__fixtures__/controls'
import { widget } from '../../../__fixtures__/documents'
import { lockLocked, offline } from '../../../__fixtures__/tiles'
import { type PageTiles, PageTilesContext } from '../../../data/page-tiles'
import type { DeviceDetailViewProps } from '../../../detail/DeviceDetailView'
import { WidgetCell } from '../../WidgetCell'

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

const full = (over: Partial<DashboardWidget> = {}): DashboardWidget => ({
  ...widget('tile0001', 'device-tile', [1]),
  look: { style: 'full' },
  ...over,
})

function draw(tile: DeviceTile, kind: string, one: DashboardWidget = full()): void {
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
    draw(dimmerOn(1), 'light', full({ look: { style: 'full', title: 'hidden' } }))
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('is the card also of a device that is away: the card says so', () => {
    draw(offline(1), 'light')
    expect(screen.getByText('card light')).toBeTruthy()
  })

  it('shows who may not read the card the detail, and reads nothing of the card for them', () => {
    hub.isAdmin = false
    draw(dimmerOn(1), 'light')
    expect(screen.getByText('detail 1 for one')).toBeTruthy()
    expect(hub.card).not.toHaveBeenCalled()
  })
})

describe('what lets somebody in, or guards the house, asks before it acts', () => {
  it('locking', () => {
    draw(lockLocked(1), 'lock')
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(hub.sent).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(hub.sent).toHaveBeenCalledWith('lock')
  })

  it('arming', () => {
    draw(alarmOff(1), 'alarm')
    fireEvent.click(screen.getByRole('radio', { name: 'Away' }))
    expect(hub.sent).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-alarm-confirm'))
    expect(hub.sent).toHaveBeenCalledWith('arm')
  })

  it('a garage', () => {
    draw(garage(1), 'cover')
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(hub.sent).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dc-cover-main'))
    expect(hub.sent).toHaveBeenCalledTimes(1)
  })

  it('the card widget from before there were styles stays as it was', () => {
    draw(lockLocked(1), 'lock', widget('card0001', 'device-card', [1]))
    fireEvent.click(screen.getByTestId('dc-lock-lock'))
    expect(hub.sent).toHaveBeenCalledWith('lock')
  })
})
