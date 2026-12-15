/**
 * Build → Automations: the Run now dialog (planning#1265). Open the row menu
 * and choose Run now:
 *   --route "/automations?tab=automations"
 *   --step "click:tbody tr:first-child td:last-child button" --step "click:text=Run now"
 * and, for the answered request, `--step "click:[aria-label^='Run '] button:has-text('Run now')"`.
 * `runNow` answers `requested` one minute after the fixed clock (the runner freezes
 * the page clock there); the history holds no manual run, so the dialog waits.
 */
import { defineFixtures } from './_define'
import { MINUTE, NOW } from './_time'
import automations from './build-automations'

export default defineFixtures({
  area: 'build-run-now',
  description: 'Build → Automations: the Run now dialog, choosing and waiting for the history',
  handlers: {
    ...automations.handlers,
    'mut:coreBlocks.runNow': { status: 'requested', requestedAt: NOW + MINUTE },
  },
})
