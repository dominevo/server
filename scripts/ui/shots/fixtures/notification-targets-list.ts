/**
 * System → Notifications → Targets, the list: a webhook and a group (core notifier). A row click
 * opens the target's edit, there is no Source column and no per-row Edit button.
 */
import { defineFixtures } from './_define'
import { notificationInstanceHandlers } from './_notification-instances'

export default defineFixtures({
  area: 'notification-targets-list',
  description: 'The Targets list: a webhook and a group, row opens edit, no Source column',
  handlers: {
    'notificationOutput.listTargetKinds': [
      {
        kind: 'webhook',
        label: 'Webhook',
        icon: 'webhook',
        addonId: 'notifiers',
        configSchema: { sections: [] },
        supportsDiscovery: false,
      },
      {
        kind: 'group',
        label: 'Group',
        icon: 'users',
        addonId: 'core-notifier',
        configSchema: { sections: [] },
        supportsDiscovery: false,
      },
    ],
    'userManagement.listUsers': [],
    'personalDeviceApp.getPushRelayInfo': {
      relayBaseUrl: 'https://relay.example.com',
      hubId: '7b0e2a54-1c3d-4f6a-9b8e-2d5c4a1f0e37',
    },
    ...notificationInstanceHandlers([
      { id: 'lan-hook', addonId: 'notifiers', kind: 'webhook', name: 'LAN webhook receiver' },
      { id: 'family', addonId: 'core-notifier', kind: 'group', name: 'Family group' },
    ]),
  },
})
