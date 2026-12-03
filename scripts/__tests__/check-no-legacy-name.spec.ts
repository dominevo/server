import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { findLegacyName, inScope, scanRepo } from '../check-no-legacy-name.js'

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

  it('excludes only the viewer and its built bundles', () => {
    expect(inScope('docs/decisions/adr-1.md')).toBe(true)
    expect(inScope('docs/design/x.md')).toBe(true)
    expect(inScope('packages/cli/CHANGELOG.md')).toBe(true)
    expect(inScope('docs/reference/coverage.md')).toBe(true)
    expect(inScope('viewer/src/a.ts')).toBe(false)
    expect(inScope('packages/addon-pipeline-orchestrator/assets/viewer/a.js')).toBe(false)
    expect(inScope('docs/architecture/overview.md')).toBe(true)
    expect(inScope('packages/cli/src/a.ts')).toBe(true)
    expect(inScope('scripts/check-no-legacy-name.ts')).toBe(true)
  })

  it('walks a real git repo: a tracked file with the name fails, an excluded path passes', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'legacy-name-'))
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
      git('init', '-q')
      mkdirSync(path.join(root, 'viewer'), { recursive: true })
      writeFileSync(path.join(root, 'viewer/a.ts'), `${NAME}\n`)
      writeFileSync(path.join(root, 'clean.ts'), 'const a = 1\n')
      git('add', '-f', '.')
      expect(scanRepo(root)).toEqual({ files: 1, findings: [] })
      writeFileSync(path.join(root, 'bad.ts'), `const n = '${NAME}'\n`)
      git('add', 'bad.ts')
      const { findings } = scanRepo(root)
      expect(findings.map((f) => [f.file, f.line])).toEqual([['bad.ts', 1]])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('finds the name inside a binary file too', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'legacy-name-bin-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' })
      writeFileSync(
        path.join(root, 'tool.bin'),
        Buffer.concat([
          Buffer.from([0, 1, 2, 0]),
          Buffer.from(`built-by-${NAME}`),
          Buffer.from([0]),
        ]),
      )
      execFileSync('git', ['add', 'tool.bin'], { cwd: root, stdio: 'pipe' })
      expect(scanRepo(root).findings.map((f) => f.file)).toEqual(['tool.bin'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
