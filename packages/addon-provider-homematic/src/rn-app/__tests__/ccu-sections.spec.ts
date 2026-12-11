import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { EN, IT } from '../i18n/index.js'
import { CCU_INITIAL_SECTION, CCU_SECTIONS, FORMER_TAB_PLACEMENT } from '../ccu-sections.js'

const ICONS = ['cpu', 'house', 'workflow', 'activity']

describe('the section model', () => {
  it('has exactly four sections in the operator order', () => {
    expect(CCU_SECTIONS.map((section) => section.id)).toEqual([
      'devices',
      'rooms',
      'automations',
      'overview',
    ])
  })

  it('opens on Devices', () => {
    expect(CCU_INITIAL_SECTION).toBe('devices')
    expect(CCU_SECTIONS[0]?.id).toBe(CCU_INITIAL_SECTION)
  })

  it('gives each section a label in both languages and an icon of the viewer catalog', () => {
    for (const section of CCU_SECTIONS) {
      expect(EN.strings[section.labelKey]).toBeTruthy()
      expect(IT.strings[section.labelKey]).toBeTruthy()
      expect(ICONS).toContain(section.icon)
    }
  })

  it('places every one of the seven former tabs', () => {
    expect(FORMER_TAB_PLACEMENT).toEqual({
      overview: { section: 'overview', kind: 'section' },
      devices: { section: 'devices', kind: 'section' },
      pairing: { section: 'devices', kind: 'toolbar-add' },
      rooms: { section: 'rooms', kind: 'section' },
      heating: { section: 'rooms', kind: 'per-room-and-top' },
      programs: { section: 'automations', kind: 'kind-filter' },
      links: { section: 'automations', kind: 'kind-filter' },
    })
    const ids = new Set(CCU_SECTIONS.map((section) => section.id))
    for (const placement of Object.values(FORMER_TAB_PLACEMENT))
      expect(ids).toContain(placement.section)
  })

  it('leaves no tab bar of its own in the app sources', () => {
    const dir = join(__dirname, '..')
    const sources = readdirSync(dir).filter((name) => name.endsWith('.tsx') || name.endsWith('.ts'))
    for (const name of sources) {
      const text = readFileSync(join(dir, name), 'utf8')
      expect(text, name).not.toMatch(/\bTabBar\b/)
      expect(text, name).not.toMatch(/\bCCU_TABS\b/)
    }
  })
})
