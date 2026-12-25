import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The ink on a solid surface is the surface's own token (planning#1422). The light primary carries a
 * dark ink, so white on it, or its ink on another colour, is too faint to read.
 */

const PACKAGES = resolve(process.cwd(), '..')

function sources(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '__tests__', 'rn-app'].includes(entry.name)) return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !/\.(spec|test)\./.test(entry.name) ? [path] : []
  })
}

/** Every package with web UI. The phone apps' own bundles (`rn-app`) have no Tailwind classes. */
const FILES = readdirSync(PACKAGES).flatMap((name) => {
  const src = join(PACKAGES, name, 'src')
  return existsSync(src) ? sources(src) : []
})

const LITERAL = /'[^'\n]*'|"[^"\n]*"|`[^`]*`/g
/** An element and its first child, both with a plain `className`: a surface and the icon on it. */
const PARENT_AND_CHILD =
  /<\w[^<>]*\bclassName="([^"]*)"[^<>]*>\s*<\w[^<>]*\bclassName="([^"]*)"[^<>]*>/g

/** The arguments of a call that starts at `open`, split at the top level. */
function argumentsAt(source: string, open: number): readonly string[] {
  const cuts: number[] = [open]
  let depth = 0
  for (let i = open; i < source.length; i += 1) {
    const char = source.charAt(i)
    if ('([{'.includes(char)) depth += 1
    else if (')]}'.includes(char)) depth -= 1
    if (depth === 0) {
      cuts.push(i)
      break
    }
    if (char === ',' && depth === 1) cuts.push(i)
  }
  return cuts.slice(1).map((end, n) => source.slice((cuts[n] ?? open) + 1, end).trim())
}

/** The classes one `cn(…)` always sets together: its plain string arguments, never a conditional one. */
function cnLists(source: string): readonly string[] {
  return [...source.matchAll(/\bcn\(/g)].map((m) =>
    argumentsAt(source, m.index + 2)
      .filter((arg) => /^(?:'[^']*'|"[^"]*")$/.test(arg))
      .join(' '),
  )
}

/** The class lists that end up on one surface, wherever the source wrote them. */
function classGroups(source: string): readonly string[] {
  return [
    ...[...source.matchAll(LITERAL)].map(([text]) => text),
    ...cnLists(source),
    ...[...source.matchAll(PARENT_AND_CHILD)].map(([, on, child]) => `${on} > ${child}`),
  ]
}

const WHITE_ON_PRIMARY = {
  surface: /(?<![\w:-])bg-primary(-fill|\/[6-9]\d)?(?![\w/-])/,
  ink: /(?<![\w:-])text-white(?![\w/-])/,
} as const
const PRIMARY_INK_ON_STATUS = {
  surface: /(?<![\w:-])(?:bg|from|via|to)-(danger|warning|success|info)(?![\w/-])/,
  ink: /(?<![\w:-])text-primary-(foreground|on)(?![\w/-])/,
} as const

type InkRule = typeof WHITE_ON_PRIMARY | typeof PRIMARY_INK_ON_STATUS

const breaking = (groups: readonly string[], { surface, ink }: InkRule): readonly string[] =>
  groups.filter((text) => surface.test(text) && ink.test(text))
const breaks = (source: string, rule: InkRule): readonly string[] =>
  breaking(classGroups(source), rule)

/** Read once for both rules. */
const GROUPS = FILES.map((file) => ({
  name: file.slice(PACKAGES.length + 1),
  groups: classGroups(readFileSync(file, 'utf8')),
}))

const inTheSources = (rule: InkRule): readonly string[] =>
  GROUPS.flatMap(({ name, groups }) => breaking(groups, rule).map((text) => `${name}: ${text}`))

describe('the ink on a solid surface', () => {
  it('is never white on primary', () => {
    expect(inTheSources(WHITE_ON_PRIMARY)).toEqual([])
  })

  it('is never the primary ink on a status colour, a gradient that ends in one included', () => {
    expect(inTheSources(PRIMARY_INK_ON_STATUS)).toEqual([])
  })
})

describe('what the scan sees', () => {
  it.each([
    ['a quoted list', `<b className="bg-primary text-white" />`],
    ['a template literal', '<b className={`px-2 bg-primary-fill ${size} text-white`} />'],
    ['two arguments of cn', `cn('bg-primary px-2', open && 'x', 'text-white')`],
    [
      'a surface and the icon on it',
      `<div className="bg-primary">\n  <Icon className="h-4 text-white" />`,
    ],
  ])('%s', (_what, source) => {
    expect(breaks(source, WHITE_ON_PRIMARY)).not.toEqual([])
  })

  it('leaves two sides of a condition and a tint apart', () => {
    expect(breaks(`cn('p-1', on ? 'bg-primary' : 'text-white')`, WHITE_ON_PRIMARY)).toEqual([])
    expect(breaks(`<b className="bg-primary/10 text-white" />`, WHITE_ON_PRIMARY)).toEqual([])
  })
})
