/**
 * The label codemod (D863). Catalog parity itself is a guard now:
 * `scripts/check-catalogs.ts`, with its spec in `scripts/__tests__/`.
 */
import { describe, expect, it } from 'vitest'
import { addLabelKeys } from '../add-label-keys.ts'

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
})
