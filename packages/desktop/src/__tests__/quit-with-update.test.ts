import { describe, expect, it, vi } from 'vitest'
import type { DesktopInstallUpdateResult } from '@dominevo/viewer-bridge'
import { QUIT_INSTALL_GUARD_MS, quitWithUpdate } from '../quit-with-update'

function setup(downloaded: boolean, result: DesktopInstallUpdateResult) {
  const exit = vi.fn()
  const install = vi.fn(() => result)
  const timers: Array<{ fn: () => void; ms: number }> = []
  quitWithUpdate({
    updateDownloaded: () => downloaded,
    install,
    exit,
    setTimer: (fn, ms) => void timers.push({ fn, ms }),
    log: vi.fn(),
  })
  return { exit, install, timers }
}

describe('quit with a downloaded update', () => {
  it('exits at once when nothing was downloaded', () => {
    const s = setup(false, { status: 'installing' })
    expect(s.install).not.toHaveBeenCalled()
    expect(s.exit).toHaveBeenCalledTimes(1)
  })

  it('installs a downloaded, staged update and waits, bounded, for the updater', () => {
    const s = setup(true, { status: 'installing' })
    expect(s.install).toHaveBeenCalledTimes(1)
    expect(s.exit).not.toHaveBeenCalled()
    expect(s.timers).toHaveLength(1)
    expect(s.timers[0]?.ms).toBe(QUIT_INSTALL_GUARD_MS)
    s.timers[0]?.fn()
    expect(s.exit).toHaveBeenCalledTimes(1)
  })

  it('exits without waiting when the update is not staged (#615 guard keeps quitAndInstall away)', () => {
    const s = setup(true, { status: 'refused-not-staged' })
    expect(s.exit).toHaveBeenCalledTimes(1)
    expect(s.timers).toHaveLength(0)
  })

  it('exits when the install throws', () => {
    const exit = vi.fn()
    quitWithUpdate({
      updateDownloaded: () => true,
      install: () => {
        throw new Error('boom')
      },
      exit,
      setTimer: vi.fn(),
      log: vi.fn(),
    })
    expect(exit).toHaveBeenCalledTimes(1)
  })
})
