import { describe, expect, it } from 'vitest'
import { hsvRgb, kelvinRgb, lightPresetRgb, lightPresetShown } from '../light-color.js'

const words = (text: string, key = '', params: Record<string, string> = {}) => ({
  key,
  params,
  text,
})

describe('the colour of a preset action', () => {
  it('is the white of its temperature, or the hue at full', () => {
    expect(lightPresetRgb('color.warm')).toEqual(kelvinRgb(2703))
    expect(lightPresetRgb('color.green')).toEqual(hsvRgb(120, 100, 100))
    expect(lightPresetRgb('playback.next')).toBeNull()
    expect(lightPresetRgb('toString')).toBeNull()
  })

  it('is the one shown only when the light says exactly it', () => {
    expect(lightPresetShown(words('2703 K'), 'color.warm')).toBe(true)
    expect(lightPresetShown(words('2900 K'), 'color.warm')).toBe(false)
    const hsv = words('Tinta 40°', 'hero:actuators.color.hsv', { h: '40' })
    expect(lightPresetShown(hsv, 'color.amber')).toBe(true)
    expect(lightPresetShown(hsv, 'color.red')).toBe(false)
  })
})
