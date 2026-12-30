/**
 * The model of the dashboards and the ports it is read and stored through also run inside the phone
 * app, where there is no page of a browser: whatever they lead to, over any number of files, is a file
 * of theirs or a package the phone app has. So no React DOM, no router, nothing of the admin UI.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')

/** The hooks beside these still read through the admin UI: `docs/architecture/ui.md` says which. */
const SHARED_DATA = [
  'call-failure',
  'draft-saver',
  'fake-port',
  'hub-port',
  'port',
  'read-errors',
  'safety-read',
  'saver-pool',
  'send-over',
  'use-dashboards',
]
const PACKAGES = new Set([
  '@dominevo/sdk',
  '@dominevo/types',
  '@dominevo/types/client',
  '@tanstack/react-query',
  'react',
])

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** What a file imports, a type and a lazy or bare import included. */
const importsOf = (source: string): readonly string[] =>
  [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)(['"])([^'"]+)\1/g)].map(
    ([, , target = '']) => target,
  )

const BROWSER =
  /\b(?:document|window|navigator|localStorage|sessionStorage)\s*(?:\?\.|\.|\[)|\b(?:HTML\w*Element|DOMRect)\b/g

/** What in `source` the phone app does not have. */
function foreignIn(file: string, source: string): readonly string[] {
  const code = withoutComments(source)
  return [
    ...importsOf(code).filter((target) => !target.startsWith('.') && !PACKAGES.has(target)),
    ...[...code.matchAll(BROWSER)].map(([word]) => word),
  ].map((what) => `${file}: ${what}`)
}

function fileOf(from: string, target: string): string {
  const path = join(dirname(from), target)
  const found = [path, `${path}.ts`, `${path}.tsx`, join(path, 'index.ts')].find(
    (one) => /\.tsx?$/.test(one) && existsSync(one),
  )
  if (!found) throw new Error(`${relative(ROOT, from)} imports ${target}, which is no source file`)
  return found
}

/** `entries` and everything they lead to. */
function reachedFrom(entries: readonly string[]): readonly string[] {
  const reached = new Set(entries)
  // A set goes on over what is added while it is walked.
  for (const file of reached) {
    // One step out of the dashboards is one too many: what is behind it says nothing more.
    if (relative(ROOT, file).startsWith('..')) continue
    for (const target of importsOf(withoutComments(readFileSync(file, 'utf8')))) {
      if (target.startsWith('.')) reached.add(fileOf(file, target))
    }
  }
  return [...reached]
}

const MODEL = readdirSync(join(ROOT, 'model'))
  .filter((name) => /\.tsx?$/.test(name))
  .map((name) => join(ROOT, 'model', name))
const DATA = SHARED_DATA.map((name) => join(ROOT, 'data', `${name}.ts`))

describe('the model and the ports of the dashboards', () => {
  const files = reachedFrom([...MODEL, ...DATA])

  it('have their sources read', () => {
    expect(MODEL.length).toBeGreaterThan(10)
    expect(files).toEqual(expect.arrayContaining(DATA))
  })

  it('lead to nothing the phone app does not have', () => {
    const found = files.flatMap((path) => {
      const file = relative(ROOT, path)
      const outside = file.startsWith('..') ? [`${file}: of the admin UI`] : []
      return [...outside, ...foreignIn(file, readFileSync(path, 'utf8'))]
    })
    expect(found).toEqual([])
  })

  it.each([
    ["import { Link } from 'react-router-dom'", 'react-router-dom'],
    ["import { createPortal } from 'react-dom'", 'react-dom'],
    ["import { Button } from '@dominevo/ui-library'", '@dominevo/ui-library'],
    ["import type { Tile } from '@dominevo/ui-library'", '@dominevo/ui-library'],
    ["import '../styles.css'\nimport 'react-dom/client'", 'react-dom/client'],
    ["const lazy = import('react-dom')", 'react-dom'],
    ['const seen = document.visibilityState', 'document.'],
  ])('finds what is not there: %s', (source, what) => {
    expect(foreignIn('model/x.ts', source)).toEqual([`model/x.ts: ${what}`])
  })
})
