import { describe, expect, it } from 'vitest'
import { findLegacyName, inScope } from '../check-no-legacy-name.js'

// The previous name, spelled from parts: this spec is in the guard's scope too.
const NAME = ['cam', 'stack'].join('')
const MIXED = ['Cam', 'Stack'].join('')

describe('check-no-legacy-name', () => {
  it('flags the name in any case, in code, prose and env prefixes', () => {
    const src = [
      `const a = '${NAME}'`,
      `// ${MIXED} did this`,
      `process.env.${NAME.toUpperCase()}_HOME`,
      'const fine = "dominevo"',
    ].join('\n')
    expect(findLegacyName('x.ts', src).map((f) => f.line)).toEqual([1, 2, 3])
  })

  it('flags a path that carries the name', () => {
    expect(findLegacyName(`docs/${NAME}-notes.md`, '')).toHaveLength(1)
    expect(findLegacyName('docs/notes.md', 'clean')).toEqual([])
  })

  it('excludes only the records, changelogs, the viewer and its built bundles', () => {
    expect(inScope('docs/decisions/adr-1.md')).toBe(false)
    expect(inScope('docs/design/x.md')).toBe(false)
    expect(inScope('packages/cli/CHANGELOG.md')).toBe(false)
    expect(inScope('viewer/src/a.ts')).toBe(false)
    expect(inScope('docs/architecture/overview.md')).toBe(true)
    expect(inScope('packages/cli/src/a.ts')).toBe(true)
    expect(inScope('scripts/check-no-legacy-name.ts')).toBe(true)
  })
})
