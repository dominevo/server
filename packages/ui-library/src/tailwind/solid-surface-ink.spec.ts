import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The ink on a solid surface is the surface's own token (planning#1422). The light primary carries a
 * dark ink, so white on it, or its ink on another colour, is too faint to read.
 */

const PACKAGES = resolve(process.cwd(), '..')

function sources(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === '__tests__') return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !/\.(spec|test)\./.test(entry.name) ? [path] : []
  })
}

const FILES = ['ui-library', 'addon-admin-ui', 'addon-agent-ui'].flatMap((name) =>
  sources(join(PACKAGES, name, 'src')),
)

/** Every quoted class list in the sources that matches both expressions. */
function classLists(surface: RegExp, ink: RegExp): readonly string[] {
  return FILES.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/'[^'\n]*'|"[^"\n]*"/g)]
      .map(([text]) => text)
      .filter((text) => surface.test(text) && ink.test(text))
      .map((text) => `${file.slice(PACKAGES.length + 1)}: ${text}`),
  )
}

describe('the ink on a solid surface', () => {
  it('is never white on primary', () => {
    expect(
      classLists(/(?<![\w:-])bg-primary(-fill|\/[6-9]\d)?(?![\w/-])/, /\btext-white\b/),
    ).toEqual([])
  })

  it('is never the primary ink on a status colour', () => {
    expect(
      classLists(
        /(?<![\w:-])bg-(danger|warning|success|info)(?![\w/-])/,
        /\btext-primary-(foreground|on)\b/,
      ),
    ).toEqual([])
  })
})
