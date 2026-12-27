/** Reads and prints an addon's package.json so that an edit changes only what was edited. */
import * as fs from 'node:fs'
import { asRecord } from '../workspace.js'
import { resolveInside } from './addon-files.js'

const BOM = '\uFEFF'

export interface PackageJson {
  readonly manifest: Readonly<Record<string, unknown>>
  /** Another manifest, with this file's BOM, indentation, line endings and final newline. */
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
    print: (next) => bom + JSON.stringify(next, null, indent).replaceAll('\n', eol) + end,
  }
}
