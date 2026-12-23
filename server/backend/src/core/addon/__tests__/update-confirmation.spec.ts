/**
 * After an update the service confirms the new version came up. "No addon of this package runs
 * here" (first install, disabled addon, an addon that lives on an agent) is not a failure and
 * leaves the backup as it always was; a runner that did not come up is a failure, keeps the
 * backup and says why.
 */
import type { IScopedLogger } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { AddonPackageService } from '../addon-package.service.js'
import type { PackageRestartResult } from '../addon-registry.service.js'

function harness(restart: PackageRestartResult): {
  confirm: () => Promise<string | null>
  clearBackup: ReturnType<typeof vi.fn>
  error: ReturnType<typeof vi.fn>
} {
  const error = vi.fn()
  const logger = { info: vi.fn(), warn: vi.fn(), error, debug: vi.fn() } as unknown as IScopedLogger
  const clearBackup = vi.fn(async () => undefined)
  const service = new AddonPackageService(
    { createLogger: () => logger } as never,
    { emit: () => undefined } as never,
    { get: () => '' } as never,
    { restartPackage: async () => restart } as never,
    {} as never,
    {} as never,
  )
  Reflect.set(service, 'installer', { clearBackup })
  const confirm = Reflect.get(service, 'confirmOrRetainBackup') as (
    name: string,
    backupDir?: string,
  ) => Promise<string | null>
  return {
    confirm: () => confirm.call(service, '@dominevo/addon-x', '/backup'),
    clearBackup,
    error,
  }
}

describe('confirmOrRetainBackup', () => {
  it('a package with nothing to restart is not a failure and keeps the backup as before', async () => {
    const h = harness({ kind: 'nothing-to-restart' })
    expect(await h.confirm()).toBeNull()
    expect(h.clearBackup).not.toHaveBeenCalled()
    expect(h.error).not.toHaveBeenCalled()
  })

  it('a restarted package clears the backup', async () => {
    const h = harness({ kind: 'restarted', restarted: ['x'] })
    expect(await h.confirm()).toBeNull()
    expect(h.clearBackup).toHaveBeenCalledTimes(1)
  })

  it('a runner still crashing is not a failure yet, and keeps the backup', async () => {
    const h = harness({ kind: 'unsettled', restarted: [], crashing: ['x'] })
    expect(await h.confirm()).toBeNull()
    expect(h.clearBackup).not.toHaveBeenCalled()
    expect(h.error).not.toHaveBeenCalled()
  })

  it('a runner that did not come up is reported, logged at error, and keeps the backup', async () => {
    const h = harness({
      kind: 'failed',
      restarted: [],
      errors: ['runner "x" did not start (failed)'],
    })
    expect(await h.confirm()).toMatch(/did not start/)
    expect(h.clearBackup).not.toHaveBeenCalled()
    expect(h.error).toHaveBeenCalledTimes(1)
  })
})
