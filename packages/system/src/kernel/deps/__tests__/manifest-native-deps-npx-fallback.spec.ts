/**
 * On an Electron host without `@electron/rebuild`, native dependencies are
 * rebuilt through `npx electron-rebuild`. That `npx` downloads into npm's
 * cache like any install, so it must be a counted child of the node on the
 * node's own cache (`execSystemNpm`), never a bare `execFile('npx')` on the
 * cache in the runtime user's home.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const npmCommand = vi.hoisted(() => ({
  runNpm: vi.fn(async () => ({ stdout: '', stderr: '' })),
  execSystemNpm: vi.fn(async () => ({ stdout: '', stderr: '' })),
}))

vi.mock('../npm-command.js', () => npmCommand)
// Installed in this workspace; a host without it is the case under test.
vi.mock('@electron/rebuild', () => ({ rebuild: undefined }))

import { installManifestNativeDeps } from '../manifest-native-deps.js'

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

describe('the npx fallback of the Electron native rebuild', () => {
  let addonDir: string
  const electron = Object.getOwnPropertyDescriptor(process.versions, 'electron')

  beforeEach(() => {
    addonDir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-npx-spec-'))
    npmCommand.runNpm.mockClear()
    npmCommand.execSystemNpm.mockClear()
    Object.defineProperty(process.versions, 'electron', { value: '35.0.0', configurable: true })
  })

  afterEach(() => {
    if (electron === undefined) Reflect.deleteProperty(process.versions, 'electron')
    else Object.defineProperty(process.versions, 'electron', electron)
    fs.rmSync(addonDir, { recursive: true, force: true })
  })

  it('runs npx as a counted child of the node, through execSystemNpm', async () => {
    const logger = makeLogger()

    await installManifestNativeDeps(
      addonDir,
      { dominevo: { nativeDependencies: { 'zz-no-such-native-module': '1.0.0' } } },
      logger,
    )

    expect(npmCommand.execSystemNpm).toHaveBeenCalledTimes(1)
    expect(npmCommand.execSystemNpm).toHaveBeenCalledWith(
      'npx',
      ['--yes', 'electron-rebuild', '-m', addonDir, '-v', '35.0.0'],
      { cwd: addonDir, timeout: 600_000, logger },
    )
  })
})
