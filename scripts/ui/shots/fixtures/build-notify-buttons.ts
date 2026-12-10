/**
 * Build → Actions editor of an action whose "Send notification" step carries
 * buttons (D1155): each one a label and a device command a tap runs. Open with
 * `--route "/automations?tab=actions&action=internal:feeder-fault"`.
 */
import { defineFixtures } from './_define'
import { NOW } from './_time'
import { ACTIONS } from './build'
import quickEdit from './build-quick-edit'

const BUTTON_ACTION = {
  id: 'internal:feeder-fault',
  name: 'Feeder fault',
  addonId: 'core-blocks',
  source: 'internal',
  readOnly: false,
  variables: [],
  steps: [
    {
      kind: 'notify',
      targetId: 'target-1',
      title: 'Feeder fault',
      body: 'The fault is still active.',
      buttons: [
        { label: 'Switch it off', deviceId: 201, actionId: 'switch.off' },
        { label: 'Switch it on', deviceId: 201, actionId: 'switch.on' },
      ],
    },
  ],
  status: { isRunning: false, lastRunAt: NOW - 3_600_000, lastError: null },
}

export default defineFixtures({
  area: 'build-notify-buttons',
  description: 'Build page: a notify step with action buttons',
  handlers: {
    ...quickEdit.handlers,
    'actions.list': [BUTTON_ACTION, ...ACTIONS],
    // no alert toast over the step under test
    'alerts.list': [],
    'alerts.getUnreadCount': 0,
  },
})
