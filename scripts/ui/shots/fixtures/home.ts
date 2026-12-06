/**
 * Home (`/home`): the system-health page. Two nodes (the shell's topology), four
 * cameras (one offline, one switched off), three integrations (one crashed, one
 * disabled), two open alerts, one addon update, two storage locations (one with
 * an unknown capacity) and two running jobs. Invented data only.
 */
import { defineFixtures } from './_define'
import { NOW } from './_time'

const camera = (id: number, name: string, online: boolean, disabled: boolean) => ({
  id,
  stableId: `cam-${id}`,
  addonId: 'provider-onvif',
  type: 'camera',
  name,
  location: null,
  disabled,
  parentDeviceId: null,
  online,
  features: [],
  isCamera: true,
  config: {},
})

export default defineFixtures({
  area: 'home',
  description: 'Home: nodes, cameras, integrations, alerts, updates, storage and jobs',
  handlers: {
    'deviceManager.listAll': [
      camera(1, 'Front door', true, false),
      camera(2, 'Driveway', false, false),
      camera(3, 'Garden', true, false),
      camera(4, 'Spare', false, true),
    ],
    'integrations.list': [
      {
        id: 'int-1',
        addonId: 'matter-broker',
        name: 'Matter broker',
        enabled: true,
        info: {},
        createdAt: NOW,
        updatedAt: NOW,
        processState: 'running',
      },
      {
        id: 'int-2',
        addonId: 'zigbee',
        name: 'Zigbee',
        enabled: true,
        info: {},
        createdAt: NOW,
        updatedAt: NOW,
        processState: 'crashed',
      },
      {
        id: 'int-3',
        addonId: 'mqtt-broker',
        name: 'MQTT',
        enabled: false,
        info: {},
        createdAt: NOW,
        updatedAt: NOW,
        processState: 'stopped',
      },
    ],
    'alerts.list': [
      {
        id: 'al-1',
        category: 'storage',
        severity: 'warning',
        title: 'Recordings disk is 82% full',
        message: 'Retention will start pruning soon.',
        status: 'active',
        read: false,
        createdAt: NOW,
        updatedAt: NOW,
        action: { href: '/system/storage', label: 'Open storage' },
      },
      {
        id: 'al-2',
        category: 'agent.offline',
        severity: 'error',
        title: 'Attic agent went offline',
        message: 'No heartbeat for 5 minutes.',
        status: 'active',
        read: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    'addons.listUpdates': [
      { name: '@dominevo/addon-ai', currentVersion: '1.4.0', latestVersion: '1.5.0' },
    ],
    'storage.listLocations': [
      {
        id: 'loc-1',
        type: 'recordings',
        displayName: 'Recordings disk',
        providerId: 'local',
        config: {},
        enabled: true,
        mode: 'active',
        capacity: { totalBytes: 2_000_000_000_000, availableBytes: 360_000_000_000 },
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'loc-2',
        type: 'eventMedia',
        displayName: 'Event media (network share)',
        providerId: 'smb',
        config: {},
        enabled: true,
        mode: 'active',
        capacity: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    'jobs.list': [
      {
        jobId: 'job-1',
        kind: 'backup.run',
        producerAddonId: 'backup',
        ownerUserId: 'system',
        audience: 'admin',
        titleKey: 'activity.kind.backup_run',
        titleParams: {},
        state: 'running',
        failure: null,
        progress: null,
        cancellable: false,
        createdAt: NOW,
        updatedAt: NOW,
        lastConfirmedAt: NOW,
        finishedAt: null,
      },
    ],
  },
})
