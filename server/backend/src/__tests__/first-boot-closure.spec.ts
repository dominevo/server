/**
 * planning#999 — a FRESH node never starts on an old server version: before
 * `ensureRequiredPackages`, the boot brings the closure to the release. Bounded:
 * first boot only, and never twice for the same target (D6).
 */
import { describe, expect, it, vi } from 'vitest'
import {
  ensureFirstBootClosure,
  type ClosureCheckResult,
  type ClosureUpdater,
  type ClosureUpdateResult,
  type FirstBootClosureState,
} from '../first-boot-closure.js'

const STAGED: ClosureUpdateResult = {
  accepted: true,
  outcome: 'staged',
  targetVersion: '0.1.95',
  message: 'Staged',
  reason: null,
  error: null,
}
const BEHIND: ClosureCheckResult = {
  latestVersion: '0.1.95',
  runningVersion: '0.1.12',
  updateAvailable: true,
  error: null,
}
const MISSING = ['@dominevo/addon-admin-ui', '@dominevo/addon-pipeline']

interface Opts {
  readonly check?: ClosureCheckResult | Error
  readonly apply?: ClosureUpdateResult | Error
  readonly fresh: boolean
  readonly state?: FirstBootClosureState
}

function harness(o: Opts) {
  let state: FirstBootClosureState = o.state ?? { pending: false, attemptedTarget: null }
  const order: string[] = []
  const lines: string[] = []
  const updater: ClosureUpdater = {
    checkServerUpdate: vi.fn(async () => {
      const c = o.check ?? BEHIND
      if (c instanceof Error) throw c
      return c
    }),
    applyServerUpdate: vi.fn(async () => {
      order.push('stage')
      const a = o.apply ?? STAGED
      if (a instanceof Error) throw a
      return a
    }),
  }
  const restart = vi.fn(() => order.push('restart'))
  const store = {
    read: () => state,
    write: (s: FirstBootClosureState) => {
      order.push(`write:${s.pending}:${s.attemptedTarget ?? '-'}`)
      state = s
    },
  }
  const run = () =>
    ensureFirstBootClosure({
      fresh: o.fresh,
      missingRequired: MISSING,
      store,
      updater,
      restart,
      log: (level, line) => lines.push(`${level}: ${line}`),
    })
  return { run, updater, restart, order, lines, state: () => state }
}

describe('ensureFirstBootClosure', () => {
  it('fresh node, seed behind, registry reachable: stages the release, records the attempt BEFORE restarting', async () => {
    const h = harness({ fresh: true })
    expect(await h.run()).toBe('restarting')
    expect(h.updater.applyServerUpdate).toHaveBeenCalledWith({ version: '0.1.95' })
    expect(h.order).toEqual(['write:true:-', 'stage', 'write:true:0.1.95', 'restart'])
    expect(h.state()).toEqual({ pending: true, attemptedTarget: '0.1.95' })
  })

  it('the boot after the swap: already on the release, pending is cleared and addons install', async () => {
    const h = harness({
      fresh: false,
      state: { pending: true, attemptedTarget: '0.1.95' },
      check: { ...BEHIND, runningVersion: '0.1.95', updateAvailable: false },
    })
    expect(await h.run()).toBe('continue')
    expect(h.restart).not.toHaveBeenCalled()
    expect(h.state()).toEqual({ pending: false, attemptedTarget: '0.1.95' })
  })

  it('two boots with the swap NOT applied: the second does not stage again, warns naming the version', async () => {
    const h1 = harness({ fresh: true })
    await h1.run()
    // The starter discarded the staged closure: back on the seed, addons still missing.
    const h2 = harness({ fresh: true, state: h1.state() })
    expect(await h2.run()).toBe('continue')
    expect(h2.updater.applyServerUpdate).not.toHaveBeenCalled()
    expect(h2.restart).not.toHaveBeenCalled()
    const warn = h2.lines.find((l) => l.startsWith('warn:'))
    expect(warn).toContain('0.1.95')
    expect(warn).toContain('did not take')
    expect(h2.state().pending).toBe(false)
    // A third boot is still the same: the marker outlives the cleared pending flag.
    const h3 = harness({ fresh: true, state: h2.state() })
    expect(await h3.run()).toBe('continue')
    expect(h3.updater.applyServerUpdate).not.toHaveBeenCalled()
  })

  it('a newer release than the one attempted is staged', async () => {
    const h = harness({
      fresh: true,
      state: { pending: false, attemptedTarget: '0.1.90' },
    })
    expect(await h.run()).toBe('restarting')
  })

  it('offline on first boot: continues with the seed, logs the hold, stays pending for the next boot', async () => {
    const h = harness({
      fresh: true,
      check: {
        latestVersion: null,
        runningVersion: '0.1.12',
        updateAvailable: false,
        error: 'ENOTFOUND',
      },
    })
    expect(await h.run()).toBe('continue')
    expect(h.updater.applyServerUpdate).not.toHaveBeenCalled()
    expect(h.state().pending).toBe(true)
    const warn = h.lines.find((l) => l.startsWith('warn:'))
    expect(warn).toContain('ENOTFOUND')
    expect(warn).toContain('@dominevo/addon-admin-ui')
    expect(warn).toContain('next boot')
    // Next boot: no longer "fresh" evidence needed, pending carries it.
    const next = harness({ fresh: false, state: h.state() })
    expect(await next.run()).toBe('restarting')
  })

  it('a refusal or a throw while staging is logged, never ends the boot, stays pending', async () => {
    const refused = harness({
      fresh: true,
      apply: {
        ...STAGED,
        accepted: false,
        outcome: 'refused',
        reason: 'staging-failed',
        message: 'x',
      },
    })
    expect(await refused.run()).toBe('continue')
    expect(refused.state().pending).toBe(true)
    expect(refused.state().attemptedTarget).toBeNull()
    const threw = harness({ fresh: true, apply: new Error('npm exploded') })
    expect(await threw.run()).toBe('continue')
    expect(threw.lines.join('\n')).toContain('npm exploded')
  })

  it('a NON-fresh node (pinned, one addon missing, nothing pending) is never touched', async () => {
    const h = harness({ fresh: false })
    expect(await h.run()).toBe('continue')
    expect(h.updater.checkServerUpdate).not.toHaveBeenCalled()
    expect(h.updater.applyServerUpdate).not.toHaveBeenCalled()
    expect(h.order).toEqual([])
    expect(h.lines).toEqual([])
  })
})
