// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  presence: 'present' as 'pending' | 'present' | 'absent' | 'unknown',
  query: vi.fn(),
  zone: undefined as string | undefined,
}))

vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/ui-library')>()
  return {
    ...actual,
    useCapabilityPresence: () => h.presence,
    useSystemGetSiteLocation: () => ({
      data: h.zone === undefined ? undefined : { timeZone: h.zone },
    }),
    useTrpcClient: () => ({ deviceHistory: { query: { query: h.query } } }),
  }
})

import { DaylightSwitchEstimate } from '../DaylightSwitchEstimate'

const SENSOR = { deviceId: 7, cap: 'ambient-light-sensor', fieldPath: 'illuminance' }
const RULE = { darkBelow: 20, hysteresis: 10, minDwellMin: 0 }
const at = (day: number, hour: number, minute = 0): number =>
  new Date(2026, 0, day, hour, minute).getTime()
const point = (t: number, mean: number | null) => ({
  t,
  samples: 1,
  mean,
  twMean: null,
  min: 0,
  max: 0,
  last: mean,
  delta: null,
  state: null,
  states: null,
})

function day(d: number, riseH: number, riseM: number, setH: number, setM: number) {
  return [
    point(at(d, 0, 30), 2),
    point(at(d, 5), 2),
    point(at(d, riseH, riseM), 80),
    point(at(d, setH, setM), 5),
    point(at(d, 23, 30), 2),
  ]
}

function answer(points: ReturnType<typeof point>[]): void {
  h.query.mockResolvedValue({
    resolution: '5m',
    truncated: false,
    series: [{ scope: '', before: null, derivedFrom: null, points }],
  })
}

function mount(rule = RULE) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const ui = (r: typeof RULE) => (
    <QueryClientProvider client={client}>
      <DaylightSwitchEstimate sensor={SENSOR} rule={r} />
    </QueryClientProvider>
  )
  const view = render(ui(rule))
  return { rerender: (r: typeof RULE) => view.rerender(ui(r)) }
}

const text = () => screen.getByTestId('daylight-switch-estimate').textContent ?? ''

beforeEach(() => {
  h.presence = 'present'
  h.zone = undefined
  h.query.mockReset()
})
afterEach(cleanup)

describe('DaylightSwitchEstimate', () => {
  it('shows the median switch times, and recomputes on a changed rule without refetching', async () => {
    answer([...day(1, 7, 40, 17, 5), ...day(2, 7, 50, 17, 15), ...day(3, 8, 30, 18, 0)])
    const view = mount()
    await waitFor(() => expect(text()).toContain('around 07:50'))
    expect(text()).toContain('around 17:15')
    expect(text()).toContain('3 complete days')
    expect(h.query).toHaveBeenCalledTimes(1)
    expect(h.query.mock.calls[0]?.[0]).toMatchObject({
      deviceId: 7,
      key: 'cap:ambient-light-sensor.illuminance',
    })

    // 80 lux never reaches darkBelow + hysteresis = 520: no day switch any more.
    view.rerender({ darkBelow: 20, hysteresis: 500, minDwellMin: 0 })
    await waitFor(() => expect(text()).toContain('no estimate'))
    expect(text()).not.toMatch(/\d\d:\d\d/)
    expect(h.query).toHaveBeenCalledTimes(1)
  })

  it('a failed read says it failed, never "no data", and shows no number', async () => {
    h.query.mockRejectedValue(new Error('history timed out'))
    mount()
    await waitFor(() => expect(text()).toContain('could not be read'))
    expect(text()).toContain('history timed out')
    expect(text()).not.toMatch(/\d\d:\d\d/)
    expect(text()).not.toContain('no recorded readings')
  })

  it('a sensor without readings says so', async () => {
    answer([])
    mount()
    await waitFor(() => expect(text()).toContain('no recorded readings'))
  })

  it('readings that never switch both ways say how much history there is', async () => {
    answer([point(at(1, 5), 2), point(at(1, 12), 3)])
    mount()
    await waitFor(() => expect(text()).toContain('2 readings over 1 calendar days'))
    expect(text()).not.toMatch(/\d\d:\d\d/)
  })

  it('history that is not installed is not reported as no readings', () => {
    h.presence = 'absent'
    mount()
    expect(text()).toContain('History is not recorded on this system')
    expect(h.query).not.toHaveBeenCalled()
  })

  it('an unanswered presence check is loading, not absent', () => {
    h.presence = 'pending'
    mount()
    expect(text()).toContain('Reading the sensor')
    expect(text()).not.toContain('not recorded')
  })

  it('reads the times in the site time zone and names it', async () => {
    h.zone = 'Asia/Tokyo'
    // 07:40 UTC is 16:40 in Tokyo; the readings cover Tokyo's whole 10th (15:30 UTC to 14:30 UTC).
    const t = (d: number, hh: number, mm: number) => Date.UTC(2026, 0, d, hh, mm)
    answer([
      point(t(9, 15, 30), 2),
      point(t(10, 7, 40), 80),
      point(t(10, 12, 0), 5),
      point(t(10, 14, 30), 2),
    ])
    mount()
    await waitFor(() => expect(text()).toContain('around 16:40'))
    expect(text()).toContain('Asia/Tokyo')
    expect(text()).toContain('approximate')
  })

  it('without a site zone it names the viewer zone', async () => {
    answer(day(1, 7, 40, 17, 5))
    mount()
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    await waitFor(() => expect(text()).toContain('around 07:40'))
    expect(text()).toContain(zone)
  })
})
