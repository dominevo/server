/** Reads and prints an addon's package.json so that an edit changes only what was edited. */
import * as fs from 'node:fs'
import { asRecord } from '../workspace.js'
import { resolveInside } from './addon-files.js'

const BOM = '\uFEFF'

/** `"key": [` … `]` as JSON.stringify prints a list of plain values, one per line. */
const PRINTED_LIST =
  /^([ \t]*"((?:[^"\\]|\\.)*)": \[)\n((?:[ \t]*(?:"(?:[^"\\]|\\.)*"|[\w.+-]+),?\n)+)[ \t]*\]/gm

/** Puts a list back on one line when `original` has a list of that name on one line. */
function keepShortLists(printed: string, original: string): string {
  return printed.replace(PRINTED_LIST, (list: string, head: string, key: string, body: string) => {
    const oneLine = original.split('\n').some((line) => {
      const at = line.indexOf(`"${key}": [`)
      return at !== -1 && /\],?\s*$/.test(line.slice(at))
    })
    if (!oneLine) return list
    const values = body.trimEnd().split('\n')
    return `${head}${values.map((value) => value.trim()).join(' ')}]`
  })
}

export interface PackageJson {
  readonly manifest: Readonly<Record<string, unknown>>
  /** Another manifest, with this file's BOM, indentation, line endings, one-line lists and final newline. */
  readonly print: (manifest: Readonly<Record<string, unknown>>) => string
}

/** Null when there is no package.json, or it does not hold an object. */
export function readPackageJson(root: string): PackageJson | null {
  const file = resolveInside(root, 'package.json')
  if (!fs.existsSync(file)) return null
  const raw = fs.readFileSync(file, 'utf8')
  const bom = raw.startsWith(BOM) ? BOM : ''
  const text = raw.slice(bom.length)

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (cause) {
    throw new Error(`${file}: package.json is not valid JSON`, { cause })
  }
  const manifest = asRecord(parsed)
  if (!manifest) return null

  const indent = /^\s*\{\r?\n([ \t]+)"/.exec(text)?.[1] ?? ''
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const end = /\s*$/.exec(text)?.[0] ?? ''
  return {
    manifest,
    print: (next) =>
      bom + keepShortLists(JSON.stringify(next, null, indent), text).replaceAll('\n', eol) + end,
  }
}
