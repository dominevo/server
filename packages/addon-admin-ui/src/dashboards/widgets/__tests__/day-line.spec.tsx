/** The numbers of the line of a day, in the language of the person. */
import type { SparklineProps, TimeSeriesChartProps } from '@dominevo/ui-library'
import { cleanup, render } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { DayLine } from '../DayLine'
import type { DaySeries } from '../use-day-series'

type Format = SparklineProps['formatValue'] | TimeSeriesChartProps['formatValue']
const drawn = vi.hoisted((): { formats: unknown[] } => ({ formats: [] }))
// uPlot needs a canvas: what the point under the pointer is written with is what this pins.
vi.mock('@dominevo/ui-library', async (importOriginal) => {
  const keep = ({ formatValue }: { readonly formatValue?: Format }): null => {
    drawn.formats.push(formatValue?.(21.4, '°C'))
    return null
  }
  return {
    ...(await importOriginal<typeof import('@dominevo/ui-library')>()),
    Sparkline: keep,
    TimeSeriesChart: keep,
  }
})

const DAY: DaySeries = {
  status: 'ok',
  points: [
    { x: 0, v: 21.4 },
    { x: 60_000, v: 22 },
  ],
  unit: '°C',
  last: 22,
  range: { low: 21.4, high: 22 },
  info: { key: 'cap:temperature-sensor.temperature', displayName: 'Temperature' },
}

beforeAll(() => i18n.changeLanguage('it'))
afterAll(() => i18n.changeLanguage('en'))
afterEach(() => {
  cleanup()
  drawn.formats = []
})

it.each([false, true])('has a comma in Italian, with its values at the sides: %s', (axes) => {
  render(<DayLine series={DAY} label="Bathroom" height={60} axes={axes} />)
  expect(drawn.formats).toEqual(['21,4°'])
})
