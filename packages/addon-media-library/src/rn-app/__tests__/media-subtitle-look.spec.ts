/** The five ready looks, what counts as changed, and where the text goes on the screen. */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SUBTITLE_LOOK,
  isCustomised,
  legacySubtitleLook,
  SUBTITLE_PRESETS,
} from '../media-subtitle-look.js'
import { pictureRect, subtitleBottom, subtitleFontSize } from '../media-subtitle-box.js'

describe('the subtitle looks', () => {
  it('has the five ready looks with their values, Classico first', () => {
    expect(Object.keys(SUBTITLE_PRESETS)).toEqual(['classic', 'box', 'yellow', 'contrast', 'soft'])
    expect(DEFAULT_SUBTITLE_LOOK).toEqual({
      preset: 'classic',
      size: 100,
      colour: 'white',
      height: 8,
      outline: 'normal',
      background: 0,
    })
    expect(SUBTITLE_PRESETS.box.background).toBe(75)
    expect(SUBTITLE_PRESETS.yellow.colour).toBe('yellow')
    expect(SUBTITLE_PRESETS.contrast).toMatchObject({ outline: 'strong', background: 100 })
    expect(SUBTITLE_PRESETS.soft.outline).toBe('soft')
  })

  it('knows when something differs from the ready look', () => {
    expect(isCustomised(SUBTITLE_PRESETS.box)).toBe(false)
    expect(isCustomised({ ...SUBTITLE_PRESETS.box, size: 120 })).toBe(true)
  })

  it('maps the old size once: medium says nothing', () => {
    expect(legacySubtitleLook('small')).toEqual({ ...DEFAULT_SUBTITLE_LOOK, size: 80 })
    expect(legacySubtitleLook('large')).toEqual({ ...DEFAULT_SUBTITLE_LOOK, size: 135 })
    expect(legacySubtitleLook('medium')).toBeNull()
    expect(legacySubtitleLook(undefined)).toBeNull()
  })
})

describe('where the text goes', () => {
  const window = { width: 390, height: 844 }

  it('lies on the picture of an upright phone, not on the black under it', () => {
    const rect = pictureRect(window, { width: 1920, height: 1080 }, 0)
    expect(rect.left).toBe(0)
    expect(rect.width).toBe(390)
    expect(rect.height).toBeCloseTo(219.4, 0)
    const bottom = subtitleBottom({ window, rect, height: 10, safeBottom: 34, reserved: 0 })
    expect(bottom).toBeCloseTo(844 - (rect.top + rect.height) + rect.height * 0.1, 3)
  })

  it('stays clear of the safe area and of what covers the foot', () => {
    const rect = { left: 0, top: 0, width: 800, height: 400 }
    const win = { width: 800, height: 400 }
    expect(subtitleBottom({ window: win, rect, height: 0, safeBottom: 21, reserved: 0 })).toBe(25)
    expect(subtitleBottom({ window: win, rect, height: 8, safeBottom: 0, reserved: 200 })).toBe(208)
  })

  it('leaves the side a panel takes, and grows with the picture and the size chosen', () => {
    expect(pictureRect({ width: 1000, height: 500 }, null, 400).width).toBe(600)
    expect(subtitleFontSize(219, 100)).toBe(16)
    expect(subtitleFontSize(500, 120)).toBeCloseTo(33, 0)
    expect(subtitleFontSize(2000, 100)).toBe(40)
  })
})
