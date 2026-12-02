import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type DuplicateAddonDeclaration,
  isFirstPartyPackage,
  judgePackageName,
  resolveAddonDistDir,
  resolveAddonPackageDir,
  unscopedName,
} from '../addon-package-dir.js'

function writePackage(addonsDir: string, name: string, addonIds: readonly string[]): string {
  const dir = path.join(addonsDir, name)
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name,
      version: '1.0.0',
      dominevo: { addons: addonIds.map((id) => ({ id })) },
    }),
  )
  return dir
}

describe('addon package directory resolution', () => {
  let addonsDir: string

  beforeEach(() => {
    addonsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-dir-'))
  })
  afterEach(() => {
    fs.rmSync(addonsDir, { recursive: true, force: true })
  })

  it('resolves a first-party addon at its @dominevo directory', () => {
    const dir = writePackage(addonsDir, '@dominevo/addon-camera', ['camera'])
    expect(resolveAddonDistDir(addonsDir, 'camera')).toBe(path.join(dir, 'dist'))
  })

  it('resolves an addon installed under another scope by the id it declares', () => {
    const dir = writePackage(addonsDir, '@other/addon-x', ['series-scraper'])
    expect(resolveAddonPackageDir(addonsDir, 'series-scraper')).toBe(dir)
    expect(resolveAddonDistDir(addonsDir, 'series-scraper')).toBe(path.join(dir, 'dist'))
  })

  it('resolves by the declared id, not by the package name', () => {
    const dir = writePackage(addonsDir, '@other/some-name', ['declared-id'])
    expect(resolveAddonPackageDir(addonsDir, 'declared-id')).toBe(dir)
    expect(resolveAddonPackageDir(addonsDir, 'some-name')).toBeNull()
  })

  it('answers null for an addon nothing installed declares', () => {
    writePackage(addonsDir, '@other/addon-x', ['x'])
    expect(resolveAddonPackageDir(addonsDir, 'missing')).toBeNull()
  })

  it('a first-party package wins a same-id collision over a third-party one sorting before it', () => {
    writePackage(addonsDir, '@aaa/addon-x', ['x'])
    const first = writePackage(addonsDir, '@dominevo/some-other-name', ['x'])
    const seen: DuplicateAddonDeclaration[] = []
    expect(resolveAddonPackageDir(addonsDir, 'x', (d) => seen.push(d))).toBe(first)
    expect(seen).toEqual([])
  })

  it('two third-party packages: the first by sorted name wins, with one warning', () => {
    writePackage(addonsDir, '@zzz/addon-x', ['x'])
    const winner = writePackage(addonsDir, '@bbb/addon-x', ['x'])
    const seen: DuplicateAddonDeclaration[] = []
    const report = (d: DuplicateAddonDeclaration): void => void seen.push(d)
    expect(resolveAddonPackageDir(addonsDir, 'x', report)).toBe(winner)
    expect(resolveAddonPackageDir(addonsDir, 'x', report)).toBe(winner)
    expect(seen).toEqual([{ addonId: 'x', chosen: '@bbb/addon-x', ignored: ['@zzz/addon-x'] }])
  })

  it('a first-party install displaces a cached third-party directory', () => {
    const third = writePackage(addonsDir, '@other/addon-x', ['x'])
    expect(resolveAddonPackageDir(addonsDir, 'x')).toBe(third)
    const first = writePackage(addonsDir, '@dominevo/renamed-x', ['x'])
    expect(resolveAddonPackageDir(addonsDir, 'x')).toBe(first)
  })

  it('does not serve a stale cached directory after the package is removed', () => {
    const dir = writePackage(addonsDir, '@other/addon-x', ['x'])
    expect(resolveAddonPackageDir(addonsDir, 'x')).toBe(dir)
    fs.rmSync(dir, { recursive: true, force: true })
    expect(resolveAddonPackageDir(addonsDir, 'x')).toBeNull()
  })
})

describe('addon package names', () => {
  it('accepts a scoped name in any scope', () => {
    expect(judgePackageName('@dominevo/addon-x')).toBe('ok')
    expect(judgePackageName('@apocaliss92/addon-series-scraper')).toBe('ok')
  })

  it('refuses an unscoped name with its own verdict', () => {
    expect(judgePackageName('addon-foo')).toBe('unscoped')
  })

  it('refuses a name that is no npm name', () => {
    expect(judgePackageName('@a/b/c')).toBe('invalid')
    expect(judgePackageName('../x')).toBe('invalid')
    expect(judgePackageName('@Other/Addon')).toBe('invalid')
  })

  it('tells the first-party scope apart and strips a scope', () => {
    expect(isFirstPartyPackage('@dominevo/addon-x')).toBe(true)
    expect(isFirstPartyPackage('@other/addon-x')).toBe(false)
    expect(unscopedName('@other/addon-x')).toBe('addon-x')
    expect(unscopedName('addon-x')).toBe('addon-x')
  })
})
