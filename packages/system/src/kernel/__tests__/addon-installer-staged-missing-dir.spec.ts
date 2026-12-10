/**
 * AddonInstaller.applyUpdateFromStaged — the install dir is not on disk.
 *
 * Every lifecycle-job addon task (install or update) lands in
 * `applyUpdateFromStaged`. A manifest entry whose directory is gone (a failed
 * first install, a manual cleanup, a reconcile that had not run yet) made the
 * swap throw "install dir … missing" although the staged tree was complete and
 * validated: the addon could not be installed or updated at all. With nothing
 * live to preserve there is no backup to take — the staged tree IS the install.
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddonInstaller } from '../addon-installer.js'

vi.mock('../deps/npm-command.js', () => ({
  runNpm: async (): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' }),
}))

const silentLogger: IScopedLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => silentLogger,
  withTags: () => silentLogger,
}

const PKG = '@dominevo/addon-provider-reolink'

describe('AddonInstaller.applyUpdateFromStaged — live install dir missing', () => {
  let tmpRoot: string
  let addonsDir: string
  let staged: string
  let installer: AddonInstaller

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-staged-missing-'))
    addonsDir = path.join(tmpRoot, 'addons')
    fs.mkdirSync(addonsDir, { recursive: true })
    staged = path.join(tmpRoot, 'staging', 'job-1', 'addon-provider-reolink')
    fs.mkdirSync(path.join(staged, 'dist'), { recursive: true })
    fs.writeFileSync(
      path.join(staged, 'package.json'),
      JSON.stringify({
        name: PKG,
        version: '2.0.0',
        dominevo: { addons: [{ id: 'provider-reolink', entry: './dist/index.js' }] },
      }),
    )
    fs.writeFileSync(path.join(staged, 'dist', 'index.js'), '// v2.0.0\n')
    installer = new AddonInstaller({ addonsDir }, silentLogger)
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('installs the staged tree when the manifest tracks an addon whose dir is gone', async () => {
    installer.manifest.upsert(PKG, {
      version: '1.0.0',
      source: 'npm',
      lastBackupDir: '/backups/earlier',
    })

    const result = await installer.applyUpdateFromStaged(PKG, '2.0.0', staged)

    expect(result.version).toBe('2.0.0')
    expect(fs.readFileSync(path.join(addonsDir, PKG, 'dist', 'index.js'), 'utf-8')).toBe(
      '// v2.0.0\n',
    )
    expect(installer.manifest.get(PKG)?.version).toBe('2.0.0')
    expect(installer.manifest.get(PKG)?.lastBackupDir).toBe('/backups/earlier')
  })

  it('still refuses an addon the manifest does not track', async () => {
    await expect(installer.applyUpdateFromStaged(PKG, '2.0.0', staged)).rejects.toThrow(
      /not currently tracked/,
    )
  })
})
