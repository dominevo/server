/**
 * Every glyph name the Admin app draws exists where it is drawn: the host draws nothing (or its
 * neutral glyph) for a name it does not know, and nothing else would say so.
 */
import { DeviceType, deviceTypeIconKey, isIconKey } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  BAR_GLYPH,
  BAR_GLYPH_NAMES,
  DEVICE_KIND_GLYPH,
  FIELD_GLYPH,
  GLYPH,
  STAT_GLYPH,
  TAB_GLYPH,
  WIDE_GLYPH,
  deviceKindGlyph,
} from '../shared/glyphs.js'

describe('the glyph names', () => {
  it('every catalog glyph is a key of the icon catalog', () => {
    const unknown = Object.values(GLYPH).filter((name) => !isIconKey(name))
    expect(unknown).toEqual([])
  })

  it('every tab, stat, field and wide glyph is a key of the icon catalog', () => {
    const names = [TAB_GLYPH, STAT_GLYPH, FIELD_GLYPH, WIDE_GLYPH].flatMap((table) =>
      Object.values(table),
    )
    expect(names.filter((name) => !isIconKey(name))).toEqual([])
  })

  it('a wide glyph is one an API 5 bar cannot draw: a name it can belongs in BAR_GLYPH', () => {
    expect(Object.values(WIDE_GLYPH).filter((name) => BAR_GLYPH_NAMES.includes(name))).toEqual([])
  })

  it('every bar glyph is one the host bar resolves', () => {
    const unknown = Object.values(BAR_GLYPH).filter((name) => !BAR_GLYPH_NAMES.includes(name))
    expect(unknown).toEqual([])
  })
})

describe('deviceKindGlyph', () => {
  it('is the shared device icon for every device type', () => {
    for (const type of Object.values(DeviceType)) {
      expect([type, deviceKindGlyph(type)]).toEqual([type, deviceTypeIconKey(type)])
    }
  })

  it('names no type the hub does not have', () => {
    const types: readonly string[] = Object.values(DeviceType)
    expect(Object.keys(DEVICE_KIND_GLYPH).filter((type) => !types.includes(type))).toEqual([])
  })

  it('draws the generic glyph for a type this build does not know', () => {
    expect(deviceKindGlyph('teleporter')).toBe(deviceTypeIconKey('teleporter'))
  })

  it('tells a camera, a siren, an alarm panel and a personal device apart', () => {
    const glyphs = ['camera', 'sensor', 'siren', 'alarm-panel', 'personal-device'].map(
      deviceKindGlyph,
    )
    expect(new Set(glyphs).size).toBe(glyphs.length)
  })
})
