// @vitest-environment jsdom
/** A series whose words are kept for administrators says so: not empty, not a failed read. */
import type { DeviceHistorySeriesInfo } from '@dominevo/types'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { HistoryChart } from '../HistoryChart'

const series: DeviceHistorySeriesInfo = {
  key: 'cap:enum-sensor.value',
  scope: '',
  kind: 'enum',
  unit: null,
  displayName: 'State',
  source: 'cap',
  values: null,
  wordsWithheld: true,
  firstTs: 0,
  lastTs: 0,
}

it('the card names the series and who may read it', () => {
  render(
    <HistoryChart
      spec={{ type: 'states', id: 'a', title: 'State', series }}
      entryFor={() => undefined}
      reads={null}
      window={{ from: 0, to: 1 }}
      compare={false}
      syncKey="k"
    />,
  )
  expect(screen.getByText('State')).toBeTruthy()
  expect(screen.getByText('Only an administrator can read these values.')).toBeTruthy()
  expect(screen.queryByText(/could not be read/)).toBeNull()
})
