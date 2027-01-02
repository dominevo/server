/**
 * EVERY hub app's phone bundle, built as it ships, names no global a phone's engine lacks
 * (planning#1667). One bare `crypto` closed the dashboards app on every phone as soon as Add was
 * pressed, while every spec was green: the specs run where a browser's globals exist.
 *
 * The entries are read from the packages' own build scripts, so a new app is judged without being
 * listed here. A use that only runs in a browser, behind a test the scan cannot read (a platform
 * check, an early return), is written in `scripts/rn-plugin-globals-allowlist.json` with its
 * reason and its count; the list only shrinks: a use that is gone must leave it.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildRnPlugin } from '../../packages/develop/src/rn-plugin/build.js'
import { missingGlobalsOf } from '../../packages/develop/src/rn-plugin/free-globals.js'

const root = resolve(import.meta.dirname, '..', '..')
const out = mkdtempSync(join(tmpdir(), 'rn-plugin-globals-'))
const BUILD = /build-rn-plugin\.ts (\S+) \S+((?: --[\w-]+)*)/g
const ZOD_ENGLISH_ONLY = '--zod-english-only'

interface Entry {
  /** `<package dir> <entry file>`: the key of the allow list. */
  readonly key: string
  readonly file: string
  readonly zodEnglishOnly: boolean
}

function entries(): readonly Entry[] {
  return readdirSync(join(root, 'packages')).flatMap((dir) => {
    let manifest: string
    try {
      manifest = readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8')
    } catch {
      // Not a package.
      return []
    }
    return [...manifest.matchAll(BUILD)].map(([, entry = '', flags = '']) => ({
      key: `packages/${dir} ${entry}`,
      file: join(root, 'packages', dir, entry),
      zodEnglishOnly: flags.includes(ZOD_ENGLISH_ONLY),
    }))
  })
}

type Allowed = Readonly<Record<string, { readonly uses: number; readonly reason: string }>>

function allowList(): Readonly<Record<string, Allowed>> {
  const read: unknown = JSON.parse(
    readFileSync(join(root, 'scripts', 'rn-plugin-globals-allowlist.json'), 'utf8'),
  )
  const list: Record<string, Allowed> = {}
  if (typeof read !== 'object' || read === null) return list
  for (const [key, names] of Object.entries(read)) {
    const allowed: Record<string, { uses: number; reason: string }> = {}
    if (typeof names !== 'object' || names === null) continue
    for (const [name, one] of Object.entries(names)) {
      if (typeof one !== 'object' || one === null) continue
      const { uses, reason } = { uses: undefined, reason: undefined, ...one }
      if (typeof uses === 'number' && typeof reason === 'string' && reason.trim() !== '') {
        allowed[name] = { uses, reason }
      }
    }
    list[key] = allowed
  }
  return list
}

const found = new Map<string, Readonly<Record<string, number>>>()
const listed = entries()

beforeAll(async () => {
  for (const [index, entry] of listed.entries()) {
    const outputs = await buildRnPlugin({
      entry: entry.file,
      outDir: join(out, String(index)),
      zodEnglishOnly: entry.zodEnglishOnly,
    })
    const native = outputs.find(({ file }) => file.endsWith('index.native.js'))
    if (native === undefined) throw new Error(`${entry.key}: no phone bundle was built`)
    const missing = missingGlobalsOf(readFileSync(native.file, 'utf8'))
    found.set(entry.key, Object.fromEntries(missing.map(({ name, uses }) => [name, uses])))
  }
}, 600_000)
afterAll(() => rmSync(out, { recursive: true, force: true }))

describe("the hub apps' phone bundles", () => {
  it('are all found: the nine that ship, and any added since', () => {
    expect(listed.length).toBeGreaterThanOrEqual(9)
    expect(listed.map(({ key }) => key)).toContain('packages/addon-admin-ui src/rn-app/index.tsx')
    expect(listed.map(({ key }) => key)).toContain(
      'packages/addon-core-apps src/apps/intercom/index.tsx',
    )
  })

  it('name no global a phone lacks, but the ones written down with their reason', () => {
    const allowed = allowList()
    const want = Object.fromEntries(
      listed.map(({ key }) => [
        key,
        Object.fromEntries(
          Object.entries(allowed[key] ?? {}).map(([name, { uses }]) => [name, uses]),
        ),
      ]),
    )
    expect(Object.fromEntries(found)).toEqual(want)
  })

  it('leave no entry in the allow list for an app that is gone', () => {
    const keys = new Set(listed.map(({ key }) => key))
    expect(Object.keys(allowList()).filter((key) => !keys.has(key))).toEqual([])
  })
})
