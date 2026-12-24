import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPackageFromNpm } from '../fs-utils.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}

/**
 * `installPackageFromNpm` replaces a flat core package folder. A fake `npm` on
 * PATH stands in for the registry: `npm pack <spec> --pack-destination <dir>`
 * packs `FAKE_PKG_DIR` as `package/` and prints the file name (planning#1449).
 */
describe('installPackageFromNpm', () => {
  let root: string
  let addonsDir: string
  let pkgSource: string
  const oldPath = process.env['PATH']
  const oldFake = process.env['FAKE_PKG_DIR']
  const oldData = process.env['DOMINEVO_DATA']

  function writePkg(version: string | null): void {
    fs.rmSync(pkgSource, { recursive: true, force: true })
    fs.mkdirSync(path.join(pkgSource, 'package', 'dist'), { recursive: true })
    if (version !== null) {
      fs.writeFileSync(path.join(pkgSource, 'package', 'package.json'), JSON.stringify({ version }))
    }
    fs.writeFileSync(path.join(pkgSource, 'package', 'dist', 'index.js'), `// ${version}\n`)
  }
  const installedVersion = (): string | null => {
    try {
      const raw: unknown = JSON.parse(
        fs.readFileSync(path.join(addonsDir, 'core-x', 'package.json'), 'utf-8'),
      )
      return typeof raw === 'object' && raw !== null && 'version' in raw
        ? String(raw.version)
        : null
    } catch {
      return null
    }
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fsu-'))
    addonsDir = path.join(root, 'addons')
    pkgSource = path.join(root, 'src')
    fs.mkdirSync(addonsDir, { recursive: true })
    const bin = path.join(root, 'bin')
    fs.mkdirSync(bin)
    const npm = path.join(bin, 'npm')
    fs.writeFileSync(
      npm,
      [
        '#!/bin/sh',
        'dest=""',
        'while [ $# -gt 0 ]; do [ "$1" = "--pack-destination" ] && dest="$2"; shift; done',
        'printf %s "$npm_config_cache" > "$FAKE_PKG_DIR/../seen-cache"',
        'tar -czf "$dest/pkg.tgz" -C "$FAKE_PKG_DIR" package',
        'echo pkg.tgz',
        '',
      ].join('\n'),
      { mode: 0o755 },
    )
    process.env['PATH'] = `${bin}${path.delimiter}${oldPath ?? ''}`
    process.env['FAKE_PKG_DIR'] = pkgSource
    process.env['DOMINEVO_DATA'] = path.join(root, 'data')
    execFileSync('tar', ['--version'])
  })
  afterEach(() => {
    process.env['PATH'] = oldPath
    if (oldFake === undefined) delete process.env['FAKE_PKG_DIR']
    else process.env['FAKE_PKG_DIR'] = oldFake
    if (oldData === undefined) delete process.env['DOMINEVO_DATA']
    else process.env['DOMINEVO_DATA'] = oldData
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('replaces a package that has a live copy and leaves no residue beside it', async () => {
    const target = path.join(addonsDir, 'core-x')
    fs.mkdirSync(target)
    fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ version: '1' }))
    writePkg('2')
    await installPackageFromNpm('core-x@2', target, logger)
    expect(installedVersion()).toBe('2')
    expect(fs.readdirSync(addonsDir).sort()).toEqual(['.swaps', 'core-x'])
    expect(fs.readdirSync(path.join(addonsDir, '.swaps'))).toEqual([])
  })

  it('installs a package that has no live copy yet', async () => {
    writePkg('1')
    await installPackageFromNpm('core-x@1', path.join(addonsDir, 'core-x'), logger)
    expect(installedVersion()).toBe('1')
    expect(fs.readdirSync(addonsDir).filter((n) => n.startsWith('.core-x'))).toEqual([])
  })

  it('runs npm on the node cache, not on the one of the runtime user', async () => {
    writePkg('1')
    await installPackageFromNpm('core-x@1', path.join(addonsDir, 'core-x'), logger)
    expect(fs.readFileSync(path.join(root, 'seen-cache'), 'utf-8')).toBe(
      path.join(root, 'data', '.npm-cache'),
    )
  })

  it('leaves the live copy in place when the new tarball is broken', async () => {
    const target = path.join(addonsDir, 'core-x')
    fs.mkdirSync(target)
    fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ version: '1' }))
    writePkg(null)
    await expect(installPackageFromNpm('core-x@2', target, logger)).rejects.toThrow()
    expect(installedVersion()).toBe('1')
    expect(fs.readdirSync(addonsDir).filter((n) => n.startsWith('.core-x'))).toEqual([])
  })
})
