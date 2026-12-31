/**
 * The model of the dashboards and the data layer (its ports and hooks) also run inside the phone
 * app, where there is no page of a browser: whatever they lead to, over any number of files, is a file
 * of theirs or a package the phone app has. So no React DOM, no router, nothing of the admin UI.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')

const PACKAGES = new Set([
  '@dominevo/sdk',
  '@dominevo/types',
  '@dominevo/types/client',
  '@tanstack/react-query',
  'react',
  'zod',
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
    if (isOfTheAdminUi(relative(ROOT, file))) continue
    for (const target of importsOf(withoutComments(readFileSync(file, 'utf8')))) {
      if (target.startsWith('.')) reached.add(fileOf(file, target))
    }
  }
  return [...reached]
}

/** Every source of a folder and of the folders in it; the specs are in their own. */
const sourcesOf = (folder: string): readonly string[] =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('__'))
    .map((name) => join(ROOT, folder, name))

/** What fills the host for the admin UI, and what is not of the dashboards at all. */
const isOfTheAdminUi = (file: string): boolean => file.startsWith('..') || file.startsWith('admin/')

const MODEL = sourcesOf('model')
const DATA = sourcesOf('data')

describe('the model and the data layer of the dashboards', () => {
  const files = reachedFrom([...MODEL, ...DATA])

  it('have their sources read', () => {
    expect(MODEL.length).toBeGreaterThan(10)
    expect(DATA.length).toBeGreaterThan(25)
    expect(files).toEqual(expect.arrayContaining([...DATA]))
  })

  it('lead to nothing the phone app does not have', () => {
    const found = files.flatMap((path) => {
      const file = relative(ROOT, path)
      const outside = isOfTheAdminUi(file) ? [`${file}: of the admin UI`] : []
      return [...outside, ...foreignIn(file, readFileSync(path, 'utf8'))]
    })
    expect(found).toEqual([])
  })

  it.each([
    'admin/page-connection.ts',
    '../lib/connection-health.ts',
  ])('counts as the admin UI: %s', (file) => expect(isOfTheAdminUi(file)).toBe(true))

  it('does not count its own files as the admin UI', () => {
    expect([...MODEL, ...DATA].filter((path) => isOfTheAdminUi(relative(ROOT, path)))).toEqual([])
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
