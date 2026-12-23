import { isRestoreRetryableError } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { DeviceConfigLoadError } from '../../moleculer/device-config-load.js'
import { DeviceMetaLoadError } from '../../moleculer/device-meta-load.js'
import { RuntimeStateLoadError } from '../../moleculer/runtime-state-load.js'

/**
 * A build refused because a stored state did not answer can answer later, so
 * the provider's slow restore retry (planning#1508) may keep trying it. The
 * errors say so by type; a plain error does not.
 */
describe('load refusals are retryable restore failures', () => {
  it.each([
    ['config', new DeviceConfigLoadError(1, 'timed out')],
    ['meta', new DeviceMetaLoadError(1, 'timed out')],
    ['runtime state', new RuntimeStateLoadError(1, 'timed out')],
  ])('the %s refusal is, directly and as a cause', (_name, err) => {
    expect(isRestoreRetryableError(err)).toBe(true)
    expect(isRestoreRetryableError(new Error('create failed', { cause: err }))).toBe(true)
  })

  it('a plain refusal is not', () => {
    expect(isRestoreRetryableError(new Error('config schema refused'))).toBe(false)
  })
})
