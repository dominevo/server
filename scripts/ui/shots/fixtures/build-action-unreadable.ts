/**
 * Build → Actions tab with an action whose stored steps cannot be read (`/automations?tab=actions`):
 * it stays in the list, says why it does not run, and is opened and saved again from there.
 */
import { defineFixtures } from './_define'
import build, { ACTIONS } from './build'

const UNREADABLE = {
  id: 'internal:boiler',
  name: 'Boiler for the evening',
  addonId: 'core-blocks',
  source: 'internal',
  readOnly: false,
  unreadable:
    'steps.0.actionId: "Run for" is now "Turn on" with a "Turn off" time: pick "Turn on" (if it is not there, reload the page or update the app)',
  status: { isRunning: false, lastRunAt: null, lastError: null },
}

export default defineFixtures({
  area: 'build-action-unreadable',
  description: 'Build page: Actions tab with an action whose stored steps cannot be read',
  handlers: {
    ...build.handlers,
    'schedulers.list': [],
    'template.list': [],
    'auth.listLoginMethods': [],
    'actions.list': [UNREADABLE, ...ACTIONS],
  },
})
