/**
 * `alertLevel` is the ONE classifier of what the bell announces (planning#1205):
 * `running` operations are pinned, `important` alerts drive the badge,
 * `informational` ones live in the Notifications tab. The table below mirrors
 * the alert centre's category mappings (`CATEGORY_MAPPINGS` in
 * `packages/system/src/builtins/alerts/alerts.addon.ts`; its spec
 * `alert-levels.spec.ts` fails when the two drift) and carries the actions the
 * centre attaches on its own.
 */
import { describe, expect, it } from 'vitest'
import type { AlertSeverity } from '../../capabilities/alerts.cap.js'
import { alertLevel, type AlertLevel, type AlertLevelFacts } from '../alert-episode.js'

const OPEN_ADDONS = { label: 'Open Addons', href: '/system/addons' } as const
// The liveness handler attaches `{ label, href }` when the finding names a page.
const LIVENESS_ACTION = { label: 'Open', href: '/devices/7' } as const

const CATEGORY_CASES: readonly (readonly [string, AlertSeverity, boolean, AlertLevel])[] = [
  ['addon.crashed', 'error', false, 'important'],
  ['addon.runner-failed', 'error', true, 'important'],
  ['addon.runner-refused', 'error', true, 'important'],
  ['system.runner-check', 'error', true, 'important'],
  ['addon.error', 'error', false, 'important'],
  ['process.crashed', 'error', false, 'important'],
  ['recording.error', 'error', false, 'important'],
  ['recording.storage.critical', 'warning', false, 'important'],
  ['notification.failed', 'error', false, 'important'],
  ['agent.offline', 'warning', false, 'important'],
  ['system.restarting', 'warning', false, 'important'],
  ['system.restart-completed', 'info', false, 'informational'],
  // The generic path attaches no action to an update notice: it is news, not a task.
  ['update.available', 'info', false, 'informational'],
  ['system.tls-cert-changed', 'warning', false, 'important'],
  ['device.unregistered', 'warning', false, 'important'],
  ['addon.installed', 'info', false, 'informational'],
  ['addon.updated', 'info', false, 'informational'],
  ['addon.uninstalled', 'info', false, 'informational'],
  ['addon.load-failed', 'error', false, 'important'],
  ['addon.unsupported-version', 'warning', false, 'important'],
  ['system.liveness-failed', 'error', true, 'important'],
  ['stream.offline', 'warning', false, 'important'],
  ['notification.rule-broken', 'warning', false, 'important'],
  ['backup.restored', 'info', false, 'informational'],
  ['model.download.progress', 'info', false, 'informational'],
]

function facts(over: Partial<AlertLevelFacts> = {}): AlertLevelFacts {
  return { severity: 'info', status: 'active', ...over }
}

describe('alertLevel', () => {
  it.each(
    CATEGORY_CASES,
  )('%s (%s, action: %s) is %s', (category, severity, hasAction, expected) => {
    const action = category === 'system.liveness-failed' ? LIVENESS_ACTION : OPEN_ADDONS
    expect(alertLevel(facts({ severity, ...(hasAction ? { action } : {}) }))).toBe(expected)
  })

  it('an info alert that carries an action is important: the operator has something to do', () => {
    expect(alertLevel(facts({ action: OPEN_ADDONS }))).toBe('important')
  })

  it('a runner-state or liveness alert stays important even if its severity were info, through its action', () => {
    expect(alertLevel(facts({ action: OPEN_ADDONS }))).toBe('important')
    expect(alertLevel(facts({ action: LIVENESS_ACTION }))).toBe('important')
  })

  it('warning, error and critical are important without an action', () => {
    for (const severity of ['warning', 'error', 'critical'] as const) {
      expect(alertLevel(facts({ severity }))).toBe('important')
    }
  })

  it('a success alert is informational unless it carries an action', () => {
    expect(alertLevel(facts({ severity: 'success' }))).toBe('informational')
    expect(alertLevel(facts({ severity: 'success', action: OPEN_ADDONS }))).toBe('important')
  })

  it('an in-progress alert with a progress value is running, whatever its severity', () => {
    expect(alertLevel(facts({ status: 'in-progress', progress: 0 }))).toBe('running')
    expect(alertLevel(facts({ status: 'in-progress', progress: 42 }))).toBe('running')
    expect(alertLevel(facts({ status: 'in-progress', progress: 10, severity: 'warning' }))).toBe(
      'running',
    )
  })

  it('in progress is running whatever the progress value says, even when absent', () => {
    expect(alertLevel(facts({ status: 'in-progress' }))).toBe('running')
  })

  it('a finished download is informational again, a failed one is an error', () => {
    expect(alertLevel(facts({ status: 'completed', progress: 100 }))).toBe('informational')
    expect(alertLevel(facts({ status: 'failed', severity: 'error' }))).toBe('important')
    // A failed operation is the operator's business whatever severity it was created with.
    expect(alertLevel(facts({ status: 'failed', severity: 'info' }))).toBe('important')
  })
})
