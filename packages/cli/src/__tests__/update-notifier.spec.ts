import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

const PKG = '@dominevo/cli'

describe('update notifier cache', () => {
  let home: string
  let stderr: MockInstance<typeof process.stderr.write>
  const originalHome = process.env.HOME
  const originalTty = process.stdout.isTTY

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-'))
    process.env.HOME = home
    delete process.env.DOMINEVO_NO_UPDATE_CHECK
    delete process.env.NO_UPDATE_NOTIFIER
    Object.defineProperty(process.stdout, 'isTTY', {
      value: true,
      configurable: true,
    })
    stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    vi.resetModules()
  })
  afterEach(() => {
    process.env.HOME = originalHome
    Object.defineProperty(process.stdout, 'isTTY', {
      value: originalTty,
      configurable: true,
    })
    vi.unstubAllGlobals()
    stderr.mockRestore()
    fs.rmSync(home, { recursive: true, force: true })
  })

  function seed(entry: Record<string, unknown>): void {
    const dir = path.join(home, '.dominevo')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'update-check.json'), JSON.stringify(entry))
  }

  it('never shows an entry recorded for another package', async () => {
    seed({
      lastCheckAt: Date.now(),
      latestVersion: '1.2.236',
      lastNotifiedVersion: null,
      pkg: 'some-other-cli',
    })
    const { maybeNotifyUpdate } = await import('../update-notifier.js')
    maybeNotifyUpdate(PKG, '0.1.4')
    expect(stderr).not.toHaveBeenCalled()
  })

  it('ignores a legacy entry that names no package', async () => {
    seed({
      lastCheckAt: Date.now(),
      latestVersion: '1.2.236',
      lastNotifiedVersion: null,
    })
    const { maybeNotifyUpdate } = await import('../update-notifier.js')
    maybeNotifyUpdate(PKG, '0.1.4')
    expect(stderr).not.toHaveBeenCalled()
  })

  it('still shows an entry recorded for this package', async () => {
    seed({
      lastCheckAt: Date.now(),
      latestVersion: '0.2.0',
      lastNotifiedVersion: null,
      pkg: PKG,
    })
    const { maybeNotifyUpdate } = await import('../update-notifier.js')
    maybeNotifyUpdate(PKG, '0.1.4')
    expect(stderr).toHaveBeenCalledOnce()
  })
})
