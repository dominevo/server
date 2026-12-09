import { describe, expect, it } from 'vitest'
import {
  deriveFormContribution,
  parseDerivedFormSettingsPatch,
} from '../device-config-contribution.js'

const OPTIONS = {
  supported: true,
  enabled: false,
  windowMs: 400,
  minWindowMs: 150,
  maxWindowMs: 1500,
}

describe('event-double-press derived form', () => {
  it('offers the opt-in and its window, with the current values', () => {
    const derived = deriveFormContribution('event-double-press', OPTIONS, null)
    const keys = derived?.sections.flatMap((s) =>
      s.fields.map((f) => Reflect.get(f as object, 'key')),
    )
    expect(keys).toEqual(['doublePress_enabled', 'doublePress_windowMs'])
  })

  it('offers nothing for a device that declares no press', () => {
    expect(
      deriveFormContribution('event-double-press', { ...OPTIONS, supported: false }, null),
    ).toBe(null)
  })

  it('re-parses a flat form patch into the setSettings payload', () => {
    expect(
      parseDerivedFormSettingsPatch('event-double-press', {
        doublePress_enabled: true,
        doublePress_windowMs: 500,
      }),
    ).toEqual({ enabled: true, windowMs: 500 })
    expect(parseDerivedFormSettingsPatch('event-double-press', {})).toEqual({})
  })
})
