/**
 * The linked heat pump's day. Its electrical power and energy may each come from another device the
 * operator picked, so nothing read here speaks for a counter that stood still (planning#1659).
 */
import type { DeviceHistoryQueryManyItem, DeviceHistoryQueryResult } from '@dominevo/types'
import { renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const HOUR = 3_600_000
const window = { from: 100 * HOUR, to: 124 * HOUR }
const KEY = (field: string) => `cap:heat-pump-status.${field}`

const hub = vi.hoisted(() => ({
  status: undefined as unknown,
  results: new Map<string, unknown>(),
}))
vi.mock('../../../../contexts/system-context', () => ({ useTrpcClient: () => ({}) }))
vi.mock('../../../../generated/system-hooks', () => ({ useCoreBlocksGetCapLinks: () => ({}) }))
vi.mock('../../../../hooks/use-capability-presence', () => ({
  useCapabilityPresence: () => 'present',
}))
vi.mock('../../../../hooks/use-device-proxy', () => ({
  useDeviceProxy: () => ({ heatPumpStatus: {}, state: { heatPumpStatus: {} } }),
  useDeviceStateSlice: () => hub.status,
}))
vi.mock('../../../device-history/use-device-history', () => ({
  readItemId: (item: DeviceHistoryQueryManyItem) => item.key,
  useDeviceSeriesList: () => ({
    list: { status: 'ok', data: [...hub.results.keys()].map((key) => ({ key, scope: '' })) },
  }),
  useHistoryReads: (items: readonly DeviceHistoryQueryManyItem[]) => ({
    status: 'ok',
    data: {
      current: new Map(
        items.map(({ key }) => [key, { ok: true, result: hub.results.get(key) }] as const),
      ),
    },
  }),
}))
const { useLinkedHeatPump } = await import('../use-heat-pump-link')

/** Held at `held` since `heldAt`; grew by `grew` half an hour before the end, or wrote nothing. */
function counter(heldAt: number, held: number, grew: number | null): DeviceHistoryQueryResult {
  const last = held + (grew ?? 0)
  const row = { samples: 1, mean: last, twMean: last, min: last, max: last, last }
  return {
    resolution: '5m',
    truncated: false,
    series: [
      {
        scope: '',
        derivedFrom: null,
        before: { t: heldAt, value: held, state: null },
        points:
          grew === null
            ? []
            : [{ ...row, t: 123.5 * HOUR, delta: grew, state: null, states: null }],
      },
    ],
  }
}

beforeEach(() => {
  hub.status = {
    power: { electricalW: 900, thermalW: 3600 },
    energy: { electricalKwh: 20, thermalKwh: 88 },
    lastFetchedAt: 130 * HOUR,
  }
  hub.results = new Map()
})
const pump = () => renderHook(() => useLinkedHeatPump(77, window)).result.current

it('a frozen electrical meter beside real heat is unknown, not 0 kWh', () => {
  hub.results.set(KEY('energy.thermalKwh'), counter(99 * HOUR, 80, 8))
  hub.results.set(KEY('energy.electricalKwh'), counter(4 * HOUR, 20, null))
  hub.results.set(KEY('power.electricalW'), counter(99 * HOUR, 300, 600))
  expect(pump()).toMatchObject({ powerW: 900, lifetimeKwh: 20, dayKwh: null, dayCop: null })
})

it('sums what each counter recorded', () => {
  hub.results.set(KEY('energy.thermalKwh'), counter(99 * HOUR, 80, 8))
  hub.results.set(KEY('energy.electricalKwh'), counter(99 * HOUR, 18, 2))
  expect(pump()).toMatchObject({ dayKwh: 2, dayCop: 4 })
})
