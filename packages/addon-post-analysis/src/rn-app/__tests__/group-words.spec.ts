/** The words of the Groups pages (planning#1600): the examples, the refusals, the templates. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@dominevo/viewer-kit', () => ({ useKitFileUpload: undefined }))

import { EXAMPLES, exampleText, onlyAtHome, testOutcome, testWorked } from '../group-outside.js'
import {
  FIRST_PRESETS,
  TRANSLATED_PRESETS,
  orderedPresets,
  presetName,
  withPreset,
  type GroupPreset,
} from '../group-presets.js'
import { GROUP_PROBLEMS, IMAGE_REASON_KEYS, groupProblem, imageProblem } from '../group-problems.js'
import { isLightColor, originalOf } from '../groups-model.js'
import { EN, IT, translatorFor } from '../i18n/index.js'

const t = translatorFor('en')
const ADDRESS = 'https://hub.example.com/api/notify'
const WORDS = { title: 'Backup', body: "It's done" }

describe('the examples', () => {
  it('are the three forms of the same message', () => {
    const json: unknown = JSON.parse(exampleText('json', ADDRESS, 'c0de', WORDS))
    expect(json).toEqual({ magicCode: 'c0de', title: 'Backup', body: "It's done" })
    for (const name of EXAMPLES) expect(exampleText(name, ADDRESS, 'c0de', WORDS)).toContain('c0de')
    expect(exampleText('javascript', ADDRESS, 'c0de', WORDS)).toContain(`fetch("${ADDRESS}"`)
  })
  it('keep an apostrophe inside the quotes of the shell', () => {
    const text = exampleText('curl', ADDRESS, 'c0de', WORDS)
    expect(text).toContain("It'\\''s done")
    const data = /-d '([\s\S]*)'$/.exec(text)?.[1]?.replaceAll("'\\''", "'")
    expect(JSON.parse(data ?? '')).toMatchObject({ body: "It's done" })
  })
  it.each([
    ['https://192.168.1.20:4443/api/notify', true],
    ['https://172.20.0.4/api/notify', true],
    ['https://172.40.0.4/api/notify', false],
    ['http://hub:4443/api/notify', true],
    ['https://hub.local/api/notify', true],
    ['https://[fd00::1]:4443/api/notify', true],
    ['https://[2001:db8::1]/api/notify', false],
    [ADDRESS, false],
    ['https://10.example.com/api/notify', false],
  ])('%s works only at home: %s', (address, home) => {
    expect(onlyAtHome(address)).toBe(home)
  })
})

describe('what became of a test', () => {
  const none = { sent: 0, failed: 0, skipped: 0, pending: 0 }
  it('says every outcome, and that nobody receives', () => {
    expect(testOutcome({ ...none, sent: 2, failed: 1 }, t)).toBe(
      'Delivered to 2 devices. 1 device could not be reached.',
    )
    expect(testOutcome(none, t)).toMatch(/^Nobody receives/)
  })
  it('is not a success when it reached no one, or not everyone', () => {
    expect(testWorked({ ...none, pending: 1 })).toBe(true)
    expect(testWorked({ ...none, sent: 1, failed: 1 })).toBe(false)
    expect(testWorked({ ...none, skipped: 1 })).toBe(false)
    expect(testWorked(none)).toBe(false)
  })
})

describe('the refusals in plain words', () => {
  it('never show a code, known or not', () => {
    expect(groupProblem(new Error('x: notification-group.rate-limited:30'), t)).toMatch(/^Too many/)
    expect(groupProblem(new Error('notification-group.brand-new'), t)).not.toContain('brand-new')
    expect(groupProblem(new Error('offline'), t)).toBe('offline')
    expect(imageProblem('url-refused-target', t)).toContain('home network')
    expect(imageProblem('brand-new', t)).not.toContain('brand-new')
  })
  it('exist in both languages', () => {
    const keys = [
      ...[...GROUP_PROBLEMS, 'other'].map((code) => `app.groups.problem.${code}`),
      ...IMAGE_REASON_KEYS.map((name) => `app.groups.image.refused.${name}`),
      ...TRANSLATED_PRESETS.map((id) => `app.groups.preset.${id}`),
      ...['sent', 'pending', 'skipped', 'failed'].flatMap((kind) => [
        `app.groups.outside.test.${kind}_one`,
        `app.groups.outside.test.${kind}_other`,
      ]),
    ]
    for (const { strings } of [EN, IT]) expect(keys.filter((key) => !(key in strings))).toEqual([])
  })
})

describe('the templates', () => {
  const preset = (id: string, over: Partial<GroupPreset> = {}): GroupPreset => ({
    id,
    name: `Name ${id}`,
    glyph: 'gear',
    color: '#4F46E5',
    family: 'service',
    ...over,
  })
  const all = [...'abcdefghij', 'docker', 'dominevo-system'].map((id) => preset(id))
  const draft = { name: '', glyph: null, color: null, devices: [7] }
  it('put the usual ones first and lose none', () => {
    const ordered = orderedPresets(all)
    expect(ordered.slice(0, 3).map((p) => p.id)).toEqual(['dominevo-system', 'docker', 'a'])
    expect(ordered).toHaveLength(all.length)
    expect(FIRST_PRESETS).toBe(8)
  })
  it('name the house ones in the language of the person', () => {
    const system = preset('dominevo-system')
    expect(presetName(system, translatorFor('it'))).toBe('Sistema')
    expect(presetName(preset('docker', { name: 'Docker' }), t)).toBe('Docker')
  })
  it('fill name, icon and colour, and leave a typed name and the devices alone', () => {
    const look = { glyph: 'gear', color: '#4F46E5', devices: [7] }
    expect(withPreset(draft, preset('a'), 'System', false)).toEqual({ ...look, name: 'System' })
    expect(withPreset({ ...draft, name: 'Mine' }, preset('a'), 'System', true).name).toBe('Mine')
    expect(withPreset({ ...draft, name: 'Old' }, preset('a'), 'System', false).name).toBe('System')
    expect(withPreset({ ...draft, name: ' ' }, preset('a'), 'System', true).name).toBe('System')
  })
})

describe('the stored look', () => {
  it('knows a colour too pale for a white icon', () => {
    expect(['#FFFFFF', '#EFEFEF', '#EAB308'].every(isLightColor)).toBe(true)
    expect(['#DC2626', '#4F46E5', '#343A40'].some(isLightColor)).toBe(false)
  })
  it('gives the original of a picture, or nothing for one it cannot frame again', () => {
    const original = { artifactId: `art_${'A'.repeat(22)}`, crop: { x: 0, y: 0, size: 1 } }
    expect(originalOf({ image: { artifactId: 'x', original } })).toEqual(original)
    expect(originalOf({ image: { artifactId: 'x' } })).toBeNull()
    expect(originalOf({})).toBeNull()
  })
})
