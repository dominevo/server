// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SensorTrend } from '../SensorTrend'

const hub = vi.hoisted(() => ({
  values: [] as (number | null)[],
  sparkline: [] as unknown[],
}))

vi.mock('../../../device-history/use-device-history', () => ({
  useHistoryReads: () => ({
    status: 'ok',
    data: {
      current: new Map([
        [
          'k',
          {
            ok: true,
            result: {
              series: [{ points: hub.values.map((v, i) => ({ t: i * 60_000, mean: v, last: v })) }],
            },
          },
        ],
      ]),
    },
  }),
}))
// uPlot needs a canvas; the props the scene hands the plot are what this spec pins.
vi.mock('../../../charts/Sparkline', () => ({
  Sparkline: (props: unknown) => {
    hub.sparkline.push(props)
    return <span data-testid="sparkline" />
  },
}))

afterEach(() => {
  cleanup()
  hub.sparkline = []
})

const reading = { quantity: 'temperature' } as never

describe('the sensor card trend (the floor of the scene)', () => {
  it('is an area line with no axes, full width, with a time-aware tooltip', () => {
    hub.values = [20, 21, 22]
    render(<SensorTrend deviceId={1} historyKey="cap:t.v" label="21" reading={reading} tone="info" />)
    const wrap = screen.getByTestId('dc-sensor-trend')
    expect(wrap.className).toContain('absolute')
    expect(hub.sparkline[0]).toMatchObject({ area: true, xIsTime: true, zeroBased: false, widthClassName: 'w-full' })
    // No scale strip: no min / max / start / now words.
    expect(screen.queryByTestId('dc-trend-max')).toBeNull()
  })
  it("wears the scene's tone, never a fixed colour", () => {
    hub.values = [20, 21, 22]
    render(<SensorTrend deviceId={1} historyKey="cap:t.v" label="21" reading={reading} tone="warning" />)
    expect(hub.sparkline[0]).toMatchObject({ token: 'warning' })
  })
  it('draws nothing from fewer than two samples', () => {
    hub.values = [20, null]
    render(<SensorTrend deviceId={1} historyKey="cap:t.v" label="21" reading={reading} tone="info" />)
    expect(screen.queryByTestId('dc-sensor-trend')).toBeNull()
  })
})
