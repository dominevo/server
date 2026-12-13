/**
 * Every category the alert centre mints has a level decision (planning#1205).
 * The classifier is `alertLevel` (`@dominevo/types`); this table is the
 * operator-facing meaning of each category, and it fails when a category is
 * added to `CATEGORY_MAPPINGS` without a decision, or when the generic path
 * starts attaching an action to one of them.
 */
import { alertLevel, type AlertLevel } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { CATEGORY_MAPPINGS } from '../alerts.addon.js'

const IMPORTANT: readonly string[] = [
  'addon.crashed',
  'addon.runner-failed',
  'addon.runner-refused',
  'system.runner-check',
  'addon.error',
  'process.crashed',
  'recording.error',
  'recording.storage.critical',
  'notification.failed',
  'agent.offline',
  'system.restarting',
  'system.tls-cert-changed',
  'device.unregistered',
  'addon.load-failed',
  'addon.unsupported-version',
  'system.liveness-failed',
  'stream.offline',
  'notification.rule-broken',
]
const INFORMATIONAL: readonly string[] = [
  'system.restart-completed',
  'update.available',
  'addon.installed',
  'addon.updated',
  'addon.uninstalled',
  'backup.restored',
  'model.download.progress',
]

function expectedLevel(category: string): AlertLevel | null {
  if (IMPORTANT.includes(category)) return 'important'
  if (INFORMATIONAL.includes(category)) return 'informational'
  return null
}

describe('alert levels of the alert centre categories', () => {
  it('every mapped category has an explicit level decision', () => {
    const undecided = Object.keys(CATEGORY_MAPPINGS).filter((c) => expectedLevel(c) === null)
    expect(undecided).toEqual([])
  })

  it.each(
    Object.entries(CATEGORY_MAPPINGS),
  )('%s: a generic alert (no action) is classified as decided', (category, mapping) => {
    // The generic emit path (`handleEvent`) attaches no action.
    const level = alertLevel({ severity: mapping.severity, status: 'active' })
    expect(level).toBe(expectedLevel(category))
  })
})
