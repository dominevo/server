import {
  contactMeasurement,
  powerMeasurement,
  temperatureMeasurement,
  textMeasurement,
} from '@dominevo/types'
import { cleanup, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UnitPreferencesProvider } from '../../../contexts/unit-preferences'
import { wireMeasurement } from './fixtures'
import { measurementText } from '../measurement-display'
import { measurementVisual } from '../../device-card/scenes/sensor/model'
import { MeasurementScene } from '../MeasurementScene'

vi.mock('../../device-card/connected/SensorTrend', () => ({
  SensorTrend: () => <i data-testid="trend-probe" />,
}))

describe('the scene a measurement moves with', () => {
  it('heat when hot, flakes when cold, still when mild', () => {
    expect(measurementVisual(wireMeasurement(temperatureMeasurement(48, null)))?.kind).toBe('heat')
    expect(measurementVisual(wireMeasurement(temperatureMeasurement(6.9, null)))).toMatchObject({
      kind: 'drop',
      speed: 'slow',
    })
    expect(measurementVisual(wireMeasurement(temperatureMeasurement(21, null)))).toBeNull()
  })

  it('the wire runs at the speed of the power and stands still at 0 W', () => {
    expect(measurementVisual(wireMeasurement(powerMeasurement(100, null)))).toMatchObject({
      kind: 'wire',
      speed: 'slow',
    })
    expect(measurementVisual(wireMeasurement(powerMeasurement(1221, null)))?.speed).toBe('normal')
    expect(measurementVisual(wireMeasurement(powerMeasurement(2900, null)))?.speed).toBe('fast')
    expect(measurementVisual(wireMeasurement(powerMeasurement(0, null)))?.dim).toBe(true)
  })

  it('a ring while a contact is open; nothing for a closed contact or a text', () => {
    expect(measurementVisual(wireMeasurement(contactMeasurement(true, null)))?.kind).toBe('ripple')
    expect(measurementVisual(wireMeasurement(contactMeasurement(false, null)))).toBeNull()
    expect(measurementVisual(wireMeasurement(textMeasurement('Eco', null)))).toBeNull()
  })
})

describe('the card draws the reading as the operator displays it', () => {
  it('a Fahrenheit preference shows °F in the scene', () => {
    render(
      <UnitPreferencesProvider value={{ system: 'metric', temperature: 'fahrenheit' }}>
        <MeasurementScene
          measurement={wireMeasurement(temperatureMeasurement(48, null))}
          lang="en"
          deviceId={1}
        />
      </UnitPreferencesProvider>,
    )
    expect(Number.parseFloat(screen.getByTestId('dc-reading-value').textContent ?? '')).toBeCloseTo(
      118.4,
      0,
    )
    expect(screen.getByText('°F')).toBeTruthy()
  })

  it('a device kW override and a role default apply; a contact keeps its words', () => {
    const base = {
      lang: 'en',
      unitPreferences: { system: 'metric', temperature: 'celsius' },
    } as const
    expect(
      measurementText({
        ...base,
        measurement: wireMeasurement(powerMeasurement(1221, null)),
        subject: { role: null, display: { unit: 'kW' } },
        roleDefaults: {},
      }).unit,
    ).toBe('kW')
    expect(
      measurementText({
        ...base,
        measurement: wireMeasurement(powerMeasurement(1221, null)),
        subject: { role: 'power-sensor' },
        roleDefaults: { 'power-sensor': { unit: 'kW' } },
      }).unit,
    ).toBe('kW')
    expect(
      measurementText({
        ...base,
        measurement: wireMeasurement(contactMeasurement(true, null)),
        subject: null,
        roleDefaults: {},
      }),
    ).toEqual({ value: 'Open', unit: null })
  })
})

describe('the trend floor behind the value', () => {
  it('a wire visual (power) draws no trend, a temperature does', () => {
    const open = () => undefined
    const power = wireMeasurement(powerMeasurement(1221, null))
    const temp = wireMeasurement(temperatureMeasurement(21, null))
    render(
      <MeasurementScene measurement={{ ...power, historyKey: 'k', reading: temp.reading }} lang="en" deviceId={1} onOpenHistory={open} />,
    )
    expect(screen.queryByTestId('trend-probe')).toBeNull()
    cleanup()
    render(
      <MeasurementScene measurement={{ ...temp, historyKey: 'k', reading: temp.reading }} lang="en" deviceId={1} onOpenHistory={open} />,
    )
    expect(screen.queryByTestId('trend-probe')).not.toBeNull()
  })
})
