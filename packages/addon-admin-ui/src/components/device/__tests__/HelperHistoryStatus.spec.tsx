// @vitest-environment jsdom
/**
 * A statistic of a temperature writes `temperature-sensor.temperature`
 * (planning#1804); one saved before that still writes `numeric-sensor.value`.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HistoryHelperSpec } from '@dominevo/types'
import { HistoryHelperStatus } from '../HelperHistoryStatus'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(cleanup)

const helper: HistoryHelperSpec = {
  kind: 'statistic',
  stat: 'max',
  window: { kind: 'rolling', span: '24h' },
  source: {
    source: { addonId: 'demo', stableId: 'station' },
    cap: 'weather-station',
    fieldPath: 'temperature',
  },
}

describe('HistoryHelperStatus of a temperature statistic', () => {
  it.each([
    ['temperature-sensor', { temperature: 21.5 }],
    ['numeric-sensor', { value: 21.5 }],
  ])('shows the reading held on %s', (cap, slice) => {
    render(
      <HistoryHelperStatus
        helper={helper}
        snapshot={{ kind: 'answered', caps: { [cap]: slice } }}
      />,
    )
    expect(screen.getByText('21.5')).toBeTruthy()
  })
})
