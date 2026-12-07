/**
 * planning#999 — the launcher's installer used to get no logger, so a held
 * addon left no trace. The logger the launcher now builds carries the
 * installer's hold line to the boot console.
 */
import { describe, expect, it } from 'vitest'
import { createLauncherLogger } from '../launcher-logger.js'

describe('createLauncherLogger', () => {
  it('renders level, scope, message, tags and meta to the sink', () => {
    const out: string[] = []
    const log = createLauncherLogger((level, line) => out.push(`${level} ${line}`))
    log.withTags({ deviceId: 7 }).warn('hello', { meta: { a: 1 } })
    expect(out).toEqual(['warn [launcher] hello {"deviceId":7} {"a":1}'])
  })

  it('carries a hold line at warn with its meta, and keeps debug off the console', () => {
    const out: string[] = []
    const log = createLauncherLogger((level, line) => out.push(`${level} ${line}`))
    log.debug('noise')
    log.warn('@x/a@latest — held at boot (no-compatible-version): needs >=0.1.95', {
      meta: { code: 'no-compatible-version' },
    })
    expect(out).toHaveLength(1)
    expect(out[0]).toContain('warn')
    expect(out[0]).toContain('held at boot')
    expect(out[0]).toContain('no-compatible-version')
  })
})
