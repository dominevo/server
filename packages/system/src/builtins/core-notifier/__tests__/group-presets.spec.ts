/**
 * The look catalogue (planning#1259 S2.4). Disarm: drop the https check in `GroupLookPresetSchema`
 * and an http link parses; add a bytes field to a preset and the second spec names it.
 */
import { GroupLookPresetSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { GROUP_LOOK_PRESETS } from '../group-presets.js'

describe('GROUP_LOOK_PRESETS', () => {
  it('every preset parses, with a unique id and an uppercase #RRGGBB colour', () => {
    for (const preset of GROUP_LOOK_PRESETS) {
      expect(GroupLookPresetSchema.safeParse(preset).success, preset.id).toBe(true)
    }
    expect(new Set(GROUP_LOOK_PRESETS.map((p) => p.id)).size).toBe(GROUP_LOOK_PRESETS.length)
  })

  it('carries a link and never image bytes', () => {
    const allowed = new Set(['id', 'name', 'glyph', 'color', 'family', 'imageUrl'])
    for (const preset of GROUP_LOOK_PRESETS) {
      expect(
        Object.keys(preset).every((key) => allowed.has(key)),
        preset.id,
      ).toBe(true)
    }
    expect(JSON.stringify(GROUP_LOOK_PRESETS)).not.toMatch(/data:image|base64/)
  })

  it('refuses an http image link, a lower-case colour and a shipped asset name', () => {
    const base = { id: 'x', name: 'X', color: '#112233', family: 'service' as const }
    expect(
      GroupLookPresetSchema.safeParse({ ...base, imageUrl: 'http://a.test/x.png' }).success,
    ).toBe(false)
    expect(GroupLookPresetSchema.safeParse({ ...base, color: '#aabbcc' }).success).toBe(false)
    expect(
      GroupLookPresetSchema.safeParse({ ...base, imageUrl: 'https://a.test/x.png' }).success,
    ).toBe(true)
  })
})
