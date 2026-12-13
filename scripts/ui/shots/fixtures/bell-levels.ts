/**
 * The alerts bell, open (planning#1205): two important alerts (one with an
 * action), one running model download pinned at the top, two informational
 * entries for the Notifications tab. Invented data only.
 */
import { defineFixtures } from './_define'
import { MINUTE, NOW } from './_time'

export default defineFixtures({
  area: 'bell-levels',
  description: 'Alerts bell: running, important and informational alerts',
  handlers: {
    'alerts.getUnreadCount': 2,
    'alerts.list': [
      {
        id: 'bl-running',
        category: 'model.download.progress',
        severity: 'info',
        title: 'Model download',
        message: 'person-detector-large is downloading',
        status: 'in-progress',
        progress: 42,
        read: false,
        createdAt: NOW - 3 * MINUTE,
        updatedAt: NOW,
      },
      {
        id: 'bl-important-action',
        category: 'google.broker-reconnect',
        severity: 'critical',
        title: 'Google needs a new sign-in',
        message: 'Work Google needs sign-in again',
        status: 'active',
        read: false,
        action: { label: 'Sign in again', href: '/integrations?tab=services' },
        createdAt: NOW - 10 * MINUTE,
        updatedAt: NOW - 10 * MINUTE,
      },
      {
        id: 'bl-important-warning',
        category: 'stream.offline',
        severity: 'warning',
        title: 'Stream offline',
        message: 'Front door has not sent frames for 5 minutes',
        status: 'active',
        read: false,
        createdAt: NOW - 20 * MINUTE,
        updatedAt: NOW - 20 * MINUTE,
      },
      {
        id: 'bl-info-installed',
        category: 'addon.installed',
        severity: 'info',
        title: 'Addon installed',
        message: 'addon-example is installed',
        status: 'active',
        read: false,
        createdAt: NOW - 40 * MINUTE,
        updatedAt: NOW - 40 * MINUTE,
      },
      {
        id: 'bl-info-restored',
        category: 'backup.restored',
        severity: 'info',
        title: 'Backup restored',
        message: 'Settings restored from last night',
        status: 'active',
        read: false,
        createdAt: NOW - 90 * MINUTE,
        updatedAt: NOW - 90 * MINUTE,
      },
    ],
  },
})
