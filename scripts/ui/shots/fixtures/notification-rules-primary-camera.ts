/**
 * System -> Notifications (planning#1249): the picture of each linked camera and the camera that
 * leads. `rule=rule-locks`: two devices, one with a saved primary camera. `rule=rule-stale`: the
 * saved camera is no longer linked. `rule=rule-any`: every lock, none named. `rule=rule-single`: no
 * device seen by several cameras. Add `&editTab=notification`. `tab=settings`: the cluster form.
 */
import { hydrateSchema } from '@dominevo/types'
import { buildCameraPicturesClusterSchema } from '../../../../packages/addon-post-analysis/src/pipeline-analytics/camera-pictures-schema.js'
import { defineFixtures } from './_define'
import { notificationInstanceHandlers } from './_notification-instances'
import targets from './notification-rule-targets'
import { NOW } from './_time'

const PHONE = 'app-phone'
const ENTRANCE = 951
const HALL = 952
const GARAGE = 953
const DRIVEWAY = 954
const FRONT_LOCK = 961
const GARAGE_DOOR = 962
const CELLAR_LOCK = 963

function device(id: number, name: string, type: string): Record<string, unknown> {
  return {
    id,
    name,
    type,
    stableId: `demo:${String(id)}`,
    addonId: 'demo',
    parentDeviceId: null,
    location: null,
    areaId: null,
    online: true,
    disabled: false,
    isCamera: type === 'camera',
    features: [],
  }
}

const LINKS: Readonly<Record<number, readonly number[]>> = {
  [ENTRANCE]: [FRONT_LOCK],
  [HALL]: [FRONT_LOCK, GARAGE_DOOR, CELLAR_LOCK],
  [GARAGE]: [GARAGE_DOOR],
  [DRIVEWAY]: [],
}

function rule(id: string, name: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    name,
    enabled: true,
    delivery: 'device-event',
    targets: [{ targetId: PHONE }],
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    media: { image: 'clean' },
    priority: 3,
    createdBy: 'admin',
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 3_600_000,
    disabledTargetIds: [],
    ...extra,
  }
}

const NAMED = { devices: [FRONT_LOCK, GARAGE_DOOR] }

export const PRIMARY_CAMERA_HANDLERS = {
  ...targets.handlers,
  'notificationRules.listRules': {
    rules: [
      rule('rule-locks', 'Doors left open', {
        conditions: NAMED,
        media: {
          image: 'clean',
          primaryCameras: [{ deviceId: FRONT_LOCK, cameraId: ENTRANCE }],
        },
      }),
      rule('rule-stale', 'Garage at night', {
        conditions: NAMED,
        media: {
          image: 'clean',
          linkedCameras: 'each',
          primaryCameras: [{ deviceId: GARAGE_DOOR, cameraId: DRIVEWAY }],
        },
      }),
      rule('rule-any', 'Any lock', { conditions: { sensorKinds: ['lock'] } }),
      rule('rule-single', 'Cellar', { conditions: { devices: [CELLAR_LOCK] } }),
    ],
  },
  'deviceManager.listAll': [
    device(ENTRANCE, 'Entrance', 'camera'),
    device(GARAGE, 'Garage', 'camera'),
    device(HALL, 'Ground floor hall', 'camera'),
    device(DRIVEWAY, 'Driveway', 'camera'),
    device(FRONT_LOCK, 'Front door lock', 'lock'),
    device(GARAGE_DOOR, 'Garage door', 'cover'),
    device(CELLAR_LOCK, 'Cellar lock', 'lock'),
  ],
  'deviceManager.listDeviceIdsByCaps': (input: { capNames?: readonly string[] }) => [
    ...(input.capNames?.includes('lock-control') === true ? [FRONT_LOCK, CELLAR_LOCK] : []),
    ...(input.capNames?.includes('cover') === true ? [GARAGE_DOOR] : []),
    ...(input.capNames?.includes('camera-streams') === true
      ? [ENTRANCE, HALL, GARAGE, DRIVEWAY]
      : []),
  ],
  'deviceManager.getLinkedDevicesBatch': (input: { deviceIds?: readonly number[] }) =>
    (input.deviceIds ?? []).map((deviceId) => ({
      deviceId,
      mode: 'explicit',
      devices: (LINKS[deviceId] ?? []).map((id) => ({
        deviceId: id,
        name: `#${String(id)}`,
        location: null,
        features: [],
        producesTrackedEvents: false,
      })),
    })),
  'addonSettings.getScopedSettings': (input: { addonId?: string }) =>
    input.addonId === 'pipeline-analytics'
      ? hydrateSchema(buildCameraPicturesClusterSchema(), {
          linkedCamerasDefault: 'each',
          liveCamerasMax: '2',
        })
      : {
          sections: [
            {
              id: 'retention',
              title: 'Alerts',
              fields: [
                { type: 'number', key: 'retentionDays', label: 'Keep alerts (days)', value: 30 },
              ],
            },
          ],
        },
  'appRules.list': { rules: [], sources: [] },
  'appRules.listSources': { sources: [], targetOptions: [] },
  ...notificationInstanceHandlers([
    {
      id: PHONE,
      addonId: 'personal-devices',
      kind: 'dominevo-app',
      name: 'Hall phone',
      enabled: true,
    },
  ]),
}

export default defineFixtures({
  area: 'notification-rules-primary-camera',
  description: 'Rule editor and settings: linked cameras and the primary camera',
  handlers: PRIMARY_CAMERA_HANDLERS,
})
