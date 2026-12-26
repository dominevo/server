// @vitest-environment jsdom
/** planning#1422: a read cut to its newest points is not drawn as if it were the whole period. */
import type { DeviceHistoryQueryManyEntry, DeviceHistorySeriesInfo } from '@dominevo/types'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { HistoryChart } from '../HistoryChart'
import { HistoryLanes } from '../HistoryLanes'
import type { HistoryChartSpec } from '../history-model'

afterEach(cleanup)

const CUT = 'Too many points for this period: only the most recent part is drawn.'
const WINDOW = { from: 0, to: 1_000 }
const info = (
  key: string,
  kind: DeviceHistorySeriesInfo['kind'],
  unit: string | null = null,
): DeviceHistorySeriesInfo => ({
  key,
  scope: '',
  kind,
  unit,
  displayName: key,
  source: 'cap',
  values: null,
  firstTs: 0,
  lastTs: 900,
})
const answer = (truncated: boolean): DeviceHistoryQueryManyEntry => ({
  ok: true,
  result: {
    resolution: 'raw',
    truncated,
    series: [
      {
        scope: '',
        before: null,
        derivedFrom: null,
        points: [
          {
            t: 500,
            samples: 1,
            mean: 1,
            twMean: null,
            min: 1,
            max: 1,
            last: 1,
            delta: null,
            state: null,
            states: null,
          },
        ],
      },
    ],
  },
})

const level = info('cap:battery.level', 'gauge', '%')
const open = info('cap:contact.open', 'boolean')
const SPECS: readonly HistoryChartSpec[] = [
  { type: 'lines', id: 'l', title: 'Level', unit: '%', group: null, series: [level] },
  { type: 'states', id: 's', title: 'Open', series: open },
  { type: 'energy', id: 'e', title: 'Energy', series: info('derived:energy', 'counter', 'kWh') },
]
const chart = (spec: HistoryChartSpec, current: boolean, previous = false, compare = false) =>
  render(
    <HistoryChart
      spec={spec}
      entryFor={(_key, before) => answer(before ? previous : current)}
      reads={{ current: new Map(), previous: new Map(), shiftMs: 1_000 }}
      window={WINDOW}
      compare={compare}
      syncKey="k"
    />,
  )

describe('a chart', () => {
  it.each(SPECS)('$type: says that its read was cut, and only then', (spec) => {
    chart(spec, false)
    expect(screen.queryByText(CUT)).toBeNull()
    cleanup()
    chart(spec, true)
    expect(screen.getByText(CUT)).toBeTruthy()
  })

  it('says it of the period before only while that is drawn', () => {
    const [lines] = SPECS
    if (lines === undefined) throw new Error('no spec')
    chart(lines, false, true)
    expect(screen.queryByText(CUT)).toBeNull()
    cleanup()
    chart(lines, false, true, true)
    expect(screen.getByText(CUT)).toBeTruthy()
  })
})

it('the lanes say it once each: the lines, and the on / off band', () => {
  render(
    <HistoryLanes
      charts={SPECS}
      entryFor={() => answer(true)}
      reads={{ current: new Map(), previous: null, shiftMs: 0 }}
      window={WINDOW}
      compare={false}
      syncKey="k"
    />,
  )
  expect(screen.getAllByText(CUT)).toHaveLength(2)
})
