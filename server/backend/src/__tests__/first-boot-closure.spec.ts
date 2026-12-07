/**
 * planning#999 — a fresh node never starts on an old server version: while a
 * required addon is not installed, the boot brings the closure to the release
 * BEFORE `ensureRequiredPackages` runs.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  ensureFirstBootClosure,
  type ClosureUpdater,
  type ClosureUpdateResult,
} from '../first-boot-closure.js'

const STAGED: ClosureUpdateResult = {
  accepted: true,
  outcome: 'staged',
  targetVersion: '0.1.95',
  message: 'Staged',
  reason: null,
  error: null,
}

function harness(result: ClosureUpdateResult | Error, missing: readonly string[]) {
  const order: string[] = []
  const lines: string[] = []
  const updater: ClosureUpdater = {
    applyServerUpdate: vi.fn(async () => {
      order.push('closure')
      if (result instanceof Error) throw result
      return result
    }),
  }
  const restart = vi.fn(() => order.push('restart'))
  const run = () =>
    ensureFirstBootClosure({
      missingRequired: missing,
      updater,
      restart,
      log: (level, line) => lines.push(`${level}: ${line}`),
    })
  return { run, updater, restart, order, lines }
}

describe('ensureFirstBootClosure', () => {
  it('seed behind + registry reachable: stages the release closure and restarts, so addons install on the new server', async () => {
    const h = harness(STAGED, ['@dominevo/addon-admin-ui', '@dominevo/addon-pipeline'])
    expect(await h.run()).toBe('restarting')
    expect(h.updater.applyServerUpdate).toHaveBeenCalledTimes(1)
    expect(h.order).toEqual(['closure', 'restart'])
    expect(h.lines.join('\n')).toContain('0.1.95')
  })

  it('already on the release: continues into the addon install, no restart', async () => {
    const h = harness({ ...STAGED, accepted: false, outcome: 'already-current' }, ['@x/a'])
    expect(await h.run()).toBe('continue')
    expect(h.restart).not.toHaveBeenCalled()
  })

  it('offline: continues with what fits the seed and LOGS the hold, naming the packages and the retry', async () => {
    const h = harness(
      {
        ...STAGED,
        accepted: false,
        outcome: 'refused',
        reason: 'latest-unresolved',
        error: null,
        message: 'Refused: could not resolve the latest version (ENOTFOUND)',
      },
      ['@dominevo/addon-admin-ui'],
    )
    expect(await h.run()).toBe('continue')
    expect(h.restart).not.toHaveBeenCalled()
    const warn = h.lines.find((l) => l.startsWith('warn:'))
    expect(warn).toContain('latest-unresolved')
    expect(warn).toContain('@dominevo/addon-admin-ui')
    expect(warn).toContain('next boot')
  })

  it('a throw while staging is logged and never ends the boot', async () => {
    const h = harness(new Error('npm exploded'), ['@x/a'])
    expect(await h.run()).toBe('continue')
    expect(h.lines.join('\n')).toContain('npm exploded')
  })

  it('not first boot (nothing required is missing): the closure is not even asked about', async () => {
    const h = harness(STAGED, [])
    expect(await h.run()).toBe('continue')
    expect(h.updater.applyServerUpdate).not.toHaveBeenCalled()
    expect(h.lines).toEqual([])
  })
})
