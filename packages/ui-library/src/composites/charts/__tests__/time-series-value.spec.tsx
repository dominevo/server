/** The latest value over a chart, and a chart that stands beside it. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TimeSeriesChart, type TimeSeriesDef } from '../TimeSeriesChart'

afterEach(cleanup)

const line = (id: string): TimeSeriesDef => ({
  id,
  label: `Line ${id}`,
  unit: '%',
  colorIndex: 0,
  points: [
    { t: 0, v: 40 },
    { t: 60_000, v: 58 },
  ],
})
const draw = (series: readonly TimeSeriesDef[], hideValue: boolean): void =>
  void render(
    <TimeSeriesChart
      title="Humidity"
      hideTitle
      hideValue={hideValue}
      series={series}
      height={100}
      formatValue={(value, unit) => `${value}${unit ?? ''}`}
    />,
  )

it('says the latest value of a line unless told that it is said beside it', () => {
  draw([line('a')], false)
  expect(screen.getByText('58%')).toBeTruthy()
  cleanup()
  draw([line('a')], true)
  expect(screen.queryByText('58%')).toBeNull()
})

it('keeps the values of more lines: only one can be said beside it', () => {
  draw([line('a'), line('b')], true)
  expect(screen.getAllByText('58%')).toHaveLength(2)
})
