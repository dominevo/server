/**
 * The label codemod (D863). Catalog parity itself is a guard:
 * `scripts/check-catalogs.ts`, with its spec beside this one.
 */
import { describe, expect, it } from 'vitest'
import { addLabelKeys } from '../i18n/add-label-keys.ts'

describe('label codemod', () => {
  it('adds keys next to literal labels, is idempotent, and leaves dynamic labels alone', () => {
    const src = `export function buildDemoSchema() {
  return { sections: [{ id: 'main', title: 'Main', fields: [
    { type: 'text', key: 'host', label: 'Host', description: 'Server' + ' name' },
    { type: 'text', key: 'dyn', label: \`Dyn \${x}\` },
  ] }] }
}
`
    const first = addLabelKeys('demo.ts', src, 'demo')
    expect(first.added).toEqual({
      'demo.s_main.title': 'Main',
      'demo.s_main.host.label': 'Host',
      'demo.s_main.host.description': 'Server name',
    })
    expect(first.source).toContain("labelKey: 'demo:demo.s_main.host.label'")
    expect(first.dynamic).toHaveLength(1)
    expect(addLabelKeys('demo.ts', first.source, 'demo').source).toBe(first.source)
  })

  it('leaves the rows of a hand-typed local table alone', () => {
    const src = `export function buildDemoSchema() {
  const PROFILES: ReadonlyArray<{ key: Profile; label: string }> = [
    { key: 'high', label: 'High' },
  ]
  return { sections: [{ id: 'main', title: 'Main', fields: PROFILES.map(toField) }] }
}
`
    const result = addLabelKeys('demo.ts', src, 'demo')
    expect(result.added).toEqual({ 'demo.s_main.title': 'Main' })
  })

  it('keys a method by its class, so two steps declaring one field do not share a key', () => {
    const src = `class AnimalClassifierStep {
  getConfigSchema() {
    return [{ type: 'multiselect', key: 'enabledClasses', label: 'Species' }]
  }
}
class VehicleClassifierStep {
  getConfigSchema() {
    return [{ type: 'multiselect', key: 'enabledClasses', label: 'Vehicle types' }]
  }
}
`
    expect(addLabelKeys('steps.ts', src, 'demo').added).toEqual({
      'animalClassifier.config.enabledClasses.label': 'Species',
      'vehicleClassifier.config.enabledClasses.label': 'Vehicle types',
    })
  })

  it('refuses to write one key for two different English texts', () => {
    const src = `export function buildDemoSchema(wide: boolean) {
  return wide
    ? [{ type: 'text', key: 'host', label: 'Host' }]
    : [{ type: 'text', key: 'host', label: 'Server name' }]
}
`
    expect(() => addLabelKeys('demo.ts', src, 'demo')).toThrow(/key collision.*demo\.host\.label/)
  })

  it('gives an empty label no key', () => {
    const src = `export function buildDemoSchema() {
  return { sections: [{ id: 'main', title: 'Main', fields: [
    { type: 'widget', key: 'grid', label: '' },
  ] }] }
}
`
    const result = addLabelKeys('demo.ts', src, 'demo')
    expect(result.added).toEqual({ 'demo.s_main.title': 'Main' })
    expect(result.source).not.toContain('demo.s_main.grid.label')
  })

  it('resolves an identifier id / key / text to its constant, and reports one it cannot resolve', () => {
    const src = `import { SESSION_PLACEMENT_SETTING_KEY } from '@dominevo/types'
const SECTION_ID = 'local-section'
const NOTE = 'A constant note'
export function buildDemoSchema(id: string) {
  return { sections: [{ id: SECTION_ID, title: 'Local', fields: [
    { type: 'select', key: SESSION_PLACEMENT_SETTING_KEY, label: 'Session placement', description: NOTE },
    { type: 'text', key: id, label: 'Unknown' },
  ] }] }
}
`
    const result = addLabelKeys('demo.ts', src, 'demo')
    expect(result.added).toEqual({
      'demo.s_local-section.title': 'Local',
      'demo.s_local-section.sessionPlacement.label': 'Session placement',
      'demo.s_local-section.sessionPlacement.description': 'A constant note',
    })
    expect(result.dynamic).toHaveLength(0)
    const unresolved = addLabelKeys(
      'demo.ts',
      `export function buildDemoSchema(id: string) {
  return { sections: [{ id: 'a', title: 'A', fields: [{ type: 'text', key: 'k', label: id }] }] }
}
`,
      'demo',
    )
    expect(unresolved.dynamic).toHaveLength(1)
  })

  it('does not take a field-name mapping for a schema field', () => {
    const src = `export const MAP = { items: { key: 'key', label: 'label' } }
`
    expect(addLabelKeys('demo.ts', src, 'demo').added).toEqual({})
  })

  it('leaves the arguments of a cap vocabulary action alone: the generator keys them', () => {
    const src = `export const CAP = { actions: [{ id: 'a.b', openArgs: [{ key: 'level', label: 'Level' }] }] }
`
    expect(addLabelKeys('demo.cap.ts', src, 'demo').added).toEqual({})
  })
})
