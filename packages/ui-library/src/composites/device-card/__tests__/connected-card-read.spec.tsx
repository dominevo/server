// @vitest-environment jsdom
/** Not known yet, not read, and no card are three answers; what was read stays when a later read fails. */
import { DeviceType } from '@dominevo/types'
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useConnectedCard, useConnectedCardKind } from '../connected/ConnectedDeviceCard'
import { ConnectedSensorCard } from '../connected/ConnectedSensorCard'

interface Read {
  readonly status: 'pending' | 'error' | 'success'
  readonly data?: unknown
}

const hub = vi.hoisted(() => ({
  device: { status: 'pending' } as { status: string; data?: unknown },
  bindings: { status: 'pending' } as { status: string; data?: unknown },
  model: { status: 'pending' } as { status: string; data?: unknown },
  refetch: vi.fn(),
}))
vi.mock('../../../generated/system-hooks', () => {
  const read = (name: 'device' | 'bindings' | 'model') => () => ({
    data: undefined,
    ...hub[name],
    isPending: hub[name].status === 'pending',
    isError: hub[name].status === 'error',
    refetch: () => hub.refetch(name),
  })
  return {
    useDeviceManagerGetDevice: read('device'),
    useDeviceManagerGetBindings: read('bindings'),
    useHeroLayoutGetHeroModel: read('model'),
  }
})
vi.mock('../../hero-model/use-hero-live-refresh', () => ({ useHeroLiveRefresh: () => {} }))

const LOCK: Read = { status: 'success', data: { type: DeviceType.Lock, role: null } }
const SENSOR: Read = { status: 'success', data: { type: DeviceType.Sensor, role: null } }
const bound = (...caps: string[]): Read => ({
  status: 'success',
  data: { entries: caps.map((capName) => ({ capName })) },
})

beforeEach(() => {
  hub.device = { status: 'pending' }
  hub.bindings = { status: 'pending' }
  hub.model = { status: 'pending' }
  hub.refetch.mockReset()
})
afterEach(cleanup)

describe('which card a device has', () => {
  const read = () => renderHook(() => useConnectedCard(1)).result.current

  it('waits, then says which one, or that there is none', () => {
    expect(read()).toEqual({ status: 'pending' })
    hub.device = LOCK
    expect(read()).toEqual({ status: 'pending' })
    hub.bindings = bound('lock-control')
    expect(read()).toEqual({ status: 'ok', kind: 'lock' })
    hub.bindings = bound()
    expect(read()).toEqual({ status: 'ok', kind: null })
  })

  it('a read that failed is not a device without a card, and only that one is read again', () => {
    hub.device = LOCK
    hub.bindings = { status: 'error' }
    const card = read()
    if (card.status !== 'failed') throw new Error(card.status)
    card.retry()
    expect(hub.refetch.mock.calls).toEqual([['bindings']])
    expect(renderHook(() => useConnectedCardKind(1)).result.current).toBeNull()
  })

  it('keeps the card when a later read fails', () => {
    hub.device = { ...LOCK, status: 'error' }
    hub.bindings = { ...bound('lock-control'), status: 'error' }
    expect(read()).toEqual({ status: 'ok', kind: 'lock' })
  })
})

describe('the card of a sensor', () => {
  const draw = () =>
    render(
      <ConnectedSensorCard
        deviceId={1}
        placeholder={<p>waiting</p>}
        fallback={<p>none</p>}
        failed={(retry) => (
          <button type="button" onClick={retry}>
            again
          </button>
        )}
      />,
    )

  it('waits, then says that it was not read, and reads it again', () => {
    hub.device = SENSOR
    draw()
    expect(screen.getByText('waiting')).toBeTruthy()
    cleanup()
    hub.model = { status: 'error' }
    draw()
    act(() => screen.getByRole('button', { name: 'again' }).click())
    expect(hub.refetch.mock.calls).toEqual([['model']])
  })

  it('has none when the hub says so, or for what is no sensor', () => {
    hub.device = SENSOR
    hub.model = { status: 'success', data: null }
    draw()
    expect(screen.getByText('none')).toBeTruthy()
    cleanup()
    hub.device = LOCK
    hub.model = { status: 'error' }
    draw()
    expect(screen.getByText('none')).toBeTruthy()
  })
})
