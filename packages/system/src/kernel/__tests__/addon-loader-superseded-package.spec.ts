/**
 * An addon that moved into a bundle of its own scope is served by the bundle.
 *
 * A node that installed both holds two packages declaring one addon id. The
 * scan order of a directory is the file system's choice, and the first package
 * that registers an id keeps it: with the retired package met first, its old
 * code would keep running and the bundle's entry would be refused. The rule
 * (D1342): a package whose every addon id is declared, with more, by another
 * installed package of the same scope is not loaded.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger, LogExtras } from '@dominevo/types'
import { AddonLoader } from '../addon-loader.js'
import { readSupersededPackages, supersededBy, supersededPackages } from '../superseded-package.js'

interface Line {
  readonly message: string
  readonly extras: LogExtras
}

function recordingLogger(warns: Line[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message, extras) => {
      warns.push({ message, extras: extras ?? {} })
    },
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

let addonsDir: string

function writePackage(name: string, ids: readonly string[], marker: string): string {
  const dir = path.join(addonsDir, name)
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name,
      version: '1.0.0',
      dominevo: { addons: ids.map((id) => ({ id, entry: `./dist/${id}.mjs` })) },
    }),
  )
  for (const id of ids) {
    fs.writeFileSync(
      path.join(dir, 'dist', `${id}.mjs`),
      `export default class A { static marker = ${JSON.stringify(marker)}; async initialize() {} async shutdown() {} }\n`,
    )
  }
  return dir
}

const ownerOf = (loader: AddonLoader, id: string): string | undefined =>
  loader.listAddons().find((a) => a.declaration.id === id)?.packageName

beforeEach(() => {
  addonsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-superseded-'))
})

afterEach(() => {
  fs.rmSync(addonsDir, { recursive: true, force: true })
})

describe('the rule', () => {
  const bundle = { name: '@acme/addon-library', addonIds: ['library', 'converter'] }
  const retired = { name: '@acme/addon-converter', addonIds: ['converter'] }

  it('names the bundle that declares every id of a package, and more', () => {
    expect(supersededBy(retired, [retired, bundle])).toBe(bundle.name)
    expect(supersededBy(bundle, [retired, bundle])).toBeNull()
    expect([...supersededPackages([bundle, retired])]).toEqual([[retired.name, bundle.name]])
  })

  it('leaves two packages with the same ids to the first-owner rule', () => {
    const twin = { name: '@acme/addon-converter-two', addonIds: ['converter'] }
    expect(supersededPackages([retired, twin]).size).toBe(0)
  })

  it('never crosses a scope, and never judges an unscoped package', () => {
    const stranger = { name: '@other/addon-library', addonIds: ['library', 'converter'] }
    expect(supersededBy(retired, [retired, stranger])).toBeNull()
    expect(
      supersededBy({ name: 'converter', addonIds: ['converter'] }, [
        { name: 'library', addonIds: ['library', 'converter'] },
      ]),
    ).toBeNull()
  })

  it('a package declaring no addon is never superseded', () => {
    expect(supersededBy({ name: '@acme/empty', addonIds: [] }, [bundle])).toBeNull()
  })

  it('with several bundles the answer does not depend on their order', () => {
    const other = { name: '@acme/addon-all', addonIds: ['converter', 'x', 'y'] }
    expect(supersededBy(retired, [bundle, other])).toBe(other.name)
    expect(supersededBy(retired, [other, bundle])).toBe(other.name)
  })

  it('a folder set aside by a removal, or parked under a dot name, is not a package', () => {
    writePackage('@acme/addon-library', ['library', 'converter'], 'bundle')
    const old = writePackage('@acme/addon-converter', ['converter'], 'retired')
    fs.renameSync(old, `${old}.removing-2027-01-01T00-00-00-000Z`)
    expect(readSupersededPackages(addonsDir)).toEqual([])
  })
})

describe('a directory scan with a bundle and the package it replaced', () => {
  // The order of `readdir` is not ours: both orders are forced through the names.
  it.each([
    ['the retired package sorts first', '@acme/addon-a-converter', '@acme/addon-z-library'],
    ['the bundle sorts first', '@acme/addon-z-converter', '@acme/addon-a-library'],
  ])('loads the id from the bundle when %s', async (_label, retiredName, bundleName) => {
    const warns: Line[] = []
    const loader = new AddonLoader(recordingLogger(warns))
    writePackage(retiredName, ['converter'], 'retired')
    writePackage(bundleName, ['library', 'converter'], 'bundle')

    await loader.loadFromDirectory(addonsDir)

    expect(ownerOf(loader, 'converter')).toBe(bundleName)
    expect(ownerOf(loader, 'library')).toBe(bundleName)
    expect(loader.listAddons().filter((a) => a.declaration.id === 'converter')).toHaveLength(1)
    const skipped = warns.find((w) => w.message.includes('package-superseded'))
    expect(skipped?.message).toContain(retiredName)
    expect(skipped?.message).toContain(bundleName)
    expect(warns.some((w) => w.message.includes('already provided by'))).toBe(false)
  })

  it('a failed update that put the old bundle back loads the old package again', async () => {
    writePackage('@acme/addon-a-converter', ['converter'], 'retired')
    const bundleDir = writePackage('@acme/addon-z-library', ['library', 'converter'], 'bundle')
    const first = new AddonLoader()
    await first.loadFromDirectory(addonsDir)
    expect(ownerOf(first, 'converter')).toBe('@acme/addon-z-library')

    // The restore: the bundle on disk is again the version that shipped one addon.
    fs.rmSync(bundleDir, { recursive: true, force: true })
    writePackage('@acme/addon-z-library', ['library'], 'old-bundle')
    const second = new AddonLoader()
    await second.loadFromDirectory(addonsDir)
    expect(ownerOf(second, 'converter')).toBe('@acme/addon-a-converter')
    expect(ownerOf(second, 'library')).toBe('@acme/addon-z-library')
  })

  it.each([
    ['the retired package sorts first', '@acme/addon-a-converter', '@acme/addon-z-library'],
    ['the bundle sorts first', '@acme/addon-z-converter', '@acme/addon-a-library'],
  ])('a bundle whose moved entry cannot be imported leaves the id with its old package when %s', async (_label, retiredName, bundleName) => {
    const warns: Line[] = []
    const loader = new AddonLoader(recordingLogger(warns))
    writePackage(retiredName, ['converter'], 'retired')
    const bundleDir = writePackage(bundleName, ['library', 'converter'], 'bundle')
    fs.writeFileSync(path.join(bundleDir, 'dist', 'converter.mjs'), 'throw new Error("broken build")\n')

    await loader.loadFromDirectory(addonsDir)

    expect(ownerOf(loader, 'converter')).toBe(retiredName)
    expect(ownerOf(loader, 'library')).toBe(bundleName)
    const kept = warns.find((w) => w.message.includes('although'))
    expect(kept?.message).toContain(retiredName)
    expect(kept?.message).toContain('did not load converter')
  })

  it('a package the caller loads from elsewhere supersedes nothing here', async () => {
    const loader = new AddonLoader()
    writePackage('@acme/addon-a-converter', ['converter'], 'retired')
    writePackage('@acme/addon-z-library', ['library', 'converter'], 'bundle')
    await loader.loadFromDirectory(addonsDir, ['@acme/addon-z-library'])
    expect(ownerOf(loader, 'converter')).toBe('@acme/addon-a-converter')
  })
})
