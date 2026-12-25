// @vitest-environment jsdom
/** Heating has its own tone, apart from the amber of a device that is on (planning#1422). */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { HeaterIllustration } from '../illustrations/HeaterIllustration'
import { HeatPumpIllustration } from '../illustrations/HeatPumpIllustration'
import { TankIllustration } from '../illustrations/TankIllustration'
import { DIAL_TONE_CLASS } from '../parts/Dial'
import { StateDot } from '../parts/StateDot'
import { heatPumpToneOf } from '../scenes/heat-pump/model'
import { heaterToneOf } from '../scenes/heater/model'
import { waterHeaterToneOf } from '../scenes/water-heater/model'
import { cardToneClass } from '../shell/Corner'

afterEach(cleanup)

const classesIn = (root: Element): string =>
  [...root.querySelectorAll('*')].map((el) => el.getAttribute('class') ?? '').join(' ')

describe('which device heats', () => {
  it('a heater heats while it is on; off or unknown it is muted', () => {
    expect(heaterToneOf(true)).toBe('heat')
    expect(heaterToneOf(false)).toBe('muted')
    expect(heaterToneOf(null)).toBe('muted')
  })

  it('a heat pump heats the rooms or the water, and cools or defrosts in info', () => {
    expect(heatPumpToneOf('heat')).toBe('heat')
    expect(heatPumpToneOf('dhw')).toBe('heat')
    expect(heatPumpToneOf('cool')).toBe('info')
    expect(heatPumpToneOf('defrost')).toBe('info')
    expect(heatPumpToneOf('running')).toBe('primary')
    expect(heatPumpToneOf('idle')).toBe('muted')
  })

  it('a water heater heats only while the water is below its target', () => {
    expect(waterHeaterToneOf('heat')).toBe('heat')
    expect(waterHeaterToneOf('idle')).toBe('primary')
    expect(waterHeaterToneOf('away')).toBe('primary')
    expect(waterHeaterToneOf('off')).toBe('muted')
  })
})

describe('how the heat tone is drawn', () => {
  it('the state word, the dial and the dot read the heat token', () => {
    expect(cardToneClass('heat')).toBe('text-heat')
    expect(DIAL_TONE_CLASS.heat).toBe('text-heat')
    const { container } = render(<StateDot tone="heat" state="heating" />)
    expect(classesIn(container)).toContain('bg-heat')
  })

  it('a heater draws its body and coils in heat only while on', () => {
    const on = classesIn(render(<HeaterIllustration on />).container)
    expect(on).toContain('text-heat')
    expect(on).toContain('stroke-heat')
    expect(on).not.toContain('primary')
    expect(classesIn(render(<HeaterIllustration on={false} />).container)).not.toMatch(
      /(text|stroke)-heat/,
    )
  })

  it('a heat pump fan is heat when it warms and info when it cools, amber when neither is known', () => {
    const warm = classesIn(
      render(<HeatPumpIllustration compressorPct={50} tone="heat" />).container,
    )
    const cold = classesIn(
      render(<HeatPumpIllustration compressorPct={50} tone="info" />).container,
    )
    expect(warm).toContain('text-heat')
    expect(cold).toContain('text-info')
    expect(cold).not.toContain('text-heat')
    const other = classesIn(
      render(<HeatPumpIllustration compressorPct={50} tone="primary" />).container,
    )
    expect(other).toContain('text-primary-text')
    expect(other).not.toMatch(/text-(heat|info)/)
  })

  it('the tank is warm at the top, and grey when off', () => {
    render(<TankIllustration fill={0.5} heating off={false} />)
    expect(screen.getByTestId('dc-tank-water')).toBeTruthy()
    expect(classesIn(document.body)).toContain('text-heat')
    cleanup()
    render(<TankIllustration fill={0.5} heating={false} off />)
    expect(classesIn(document.body)).not.toContain('text-heat')
  })
})
