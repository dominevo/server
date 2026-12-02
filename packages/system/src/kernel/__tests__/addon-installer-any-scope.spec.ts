/**
 * AddonInstaller — packages from any npm scope (planning#868).
 *
 * An addon is any package declaring a non-empty `dominevo.addons[]`; the scope
 * is not part of the rule. A package that declares none, or whose name could
 * escape `addonsDir`, is refused before anything lands.
 */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AddonInstaller } from '../addon-installer.js'

function makeTgz(tmpRoot: string, name: string, addons: readonly object[] | undefined): string {
  const stage = fs.mkdtempSync(path.join(tmpRoot, 'stage-'))
  const pkgDir = path.join(stage, 'package')
  fs.mkdirSync(path.join(pkgDir, 'dist'), { recursive: true })
  fs.writeFileSync(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({
      name,
      version: '1.0.0',
      main: 'dist/index.js',
      files: ['dist'],
      ...(addons ? { dominevo: { addons } } : {}),
    }),
  )
  fs.writeFileSync(path.join(pkgDir, 'dist', 'index.js'), 'module.exports={}\n')
  const tgz = path.join(tmpRoot, `${stage.split(path.sep).pop()}.tgz`)
  execFileSync('tar', ['-czf', tgz, '-C', stage, 'package'])
  return tgz
}

describe('AddonInstaller with a non-@dominevo scope', () => {
  let tmpRoot: string
  let addonsDir: string
  let installer: AddonInstaller

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-any-scope-'))
    addonsDir = path.join(tmpRoot, 'addons')
    fs.mkdirSync(addonsDir, { recursive: true })
    installer = new AddonInstaller({ addonsDir })
  })
  afterEach(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

  it('installs, lists and finds an addon from another scope', async () => {
    const name = '@apocaliss92/addon-series-scraper'
    const result = await installer.installFromTgz(
      makeTgz(tmpRoot, name, [{ id: 'series-scraper', name, entry: './dist/index.js' }]),
    )
    expect(result).toEqual({ name, version: '1.0.0' })
    expect(fs.existsSync(path.join(addonsDir, name, 'dist', 'index.js'))).toBe(true)
    expect(installer.listInstalled().map((p) => p.name)).toEqual([name])
    expect(installer.getInstalledPackage(name)?.version).toBe('1.0.0')
  })

  it('refuses a package without dominevo.addons, and one with an empty list', async () => {
    await expect(
      installer.installFromTgz(makeTgz(tmpRoot, '@other/addon-x', undefined)),
    ).rejects.toThrow(/no dominevo\.addons/)
    await expect(installer.installFromTgz(makeTgz(tmpRoot, '@other/addon-y', []))).rejects.toThrow(
      /no dominevo\.addons/,
    )
    expect(fs.existsSync(path.join(addonsDir, '@other'))).toBe(false)
  })

  it('refuses a name that would escape the addons dir', async () => {
    await expect(
      installer.installFromTgz(makeTgz(tmpRoot, '../evil', [{ id: 'e' }])),
    ).rejects.toThrow(/not a valid npm package name/)
  })

  it('refuses an unscoped addon: it would land in the legacy flat dir of a first-party one', async () => {
    await expect(
      installer.installFromTgz(makeTgz(tmpRoot, 'addon-foo', [{ id: 'foo' }])),
    ).rejects.toThrow(/not scoped/)
    expect(fs.existsSync(path.join(addonsDir, 'addon-foo'))).toBe(false)
  })

  it('never maps another scope onto a first-party package legacy flat dir', () => {
    const flat = path.join(addonsDir, 'addon-pipeline')
    fs.mkdirSync(flat, { recursive: true })
    fs.writeFileSync(
      path.join(flat, 'package.json'),
      JSON.stringify({ name: '@dominevo/addon-pipeline', version: '9.9.9' }),
    )
    expect(installer.isInstalled('@dominevo/addon-pipeline')).toBe(true)
    expect(installer.isInstalled('@other/addon-pipeline')).toBe(false)
    expect(installer.getInstalledPackage('@other/addon-pipeline')).toBeNull()
  })
})
