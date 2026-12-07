/**
 * System → Notifications → Alarm (`/notifications?tab=alarm`): one alarm
 * config covering a kitchen window, a garage door and a camera, with the two
 * openings read live, so the sensor table shows each device's area and room
 * under its name. Pair it with the `areas` fixture (the areas and the fleet).
 */
import { defineFixtures } from './_define'

export default defineFixtures({
  area: 'notification-alarm',
  description:
    'Alarm page: one config, two openings (kitchen window, garage door) under away, one under home; needs the areas fixture for the area names',
  handlers: {
    'notificationRules.getAlarmConfig': {
      deviceId: 900,
      settings: {
        entryDelaySec: 30,
        exitDelaySec: 45,
        triggeredDurationSec: 120,
        announceArm: false,
        announceTargets: [],
        nonBlocking: [],
        blocking: [],
        secureOnArmOff: [],
        modeDelays: [],
      },
      coverage: [
        {
          mode: 'away',
          ruleCount: 1,
          allDevices: false,
          allDevicesExcept: [],
          deviceIds: [203, 205, 202],
          skippedDevices: [],
        },
        {
          mode: 'home',
          ruleCount: 1,
          allDevices: false,
          allDevicesExcept: [],
          deviceIds: [205],
          skippedDevices: [],
        },
      ],
      live: {
        state: 'disarmed',
        targetMode: null,
        availableModes: ['home', 'away'],
        openings: [
          { mode: 'away', devices: [], unknown: [] },
          { mode: 'home', devices: [], unknown: [] },
        ],
        exclusions: [],
        bypassedInputs: [],
      },
    },
    'notificationRules.getAlarmSensors': {
      sensors: [
        {
          deviceId: 203,
          reading: 'closed',
          state: 'closed',
          unknownWhy: null,
          online: true,
          controllable: false,
        },
        {
          deviceId: 205,
          reading: 'closed',
          state: 'closed',
          unknownWhy: null,
          online: true,
          controllable: false,
        },
      ],
      readAt: 1,
    },
    'deviceManager.listDeviceIdsByCaps': [203, 205],
    'deviceManager.listSiteZones': [],
    'preferences.get': null,
  },
})
