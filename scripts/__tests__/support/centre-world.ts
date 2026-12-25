/**
 * The real notification centre over records in memory, for messages whose row only the centre
 * itself makes: a rule of the operator, the event, the queue, and the send at the end of it. Only
 * the notifier is replaced.
 */
import {
  DeviceType,
  DOMINEVO_APP_TARGET_KIND,
  type NcRuleInput,
  NcRuleInputSchema,
  type Notification,
  scheduleForSendTimes,
} from '@dominevo/types'
import { vi } from 'vitest'
import { makeSilentLogger } from '../../../packages/addon-post-analysis/src/pipeline-analytics/__tests__/test-helpers.js'
import { makeFakeDeviceSettings } from '../../../packages/addon-post-analysis/src/notification-center/__tests__/fake-device-settings.js'
import {
  makeNcRecords,
  ncPruneWindowsPort,
  ncTable,
} from '../../../packages/addon-post-analysis/src/notification-center/__tests__/support/nc-test-deps.js'
import {
  makePanelContext,
  TEST_PANEL_ID,
} from '../../../packages/addon-post-analysis/src/notification-center/alarm/__tests__/panel-test-context.js'
import { NcAlarmPanelDevice } from '../../../packages/addon-post-analysis/src/notification-center/alarm/alarm-panel-device.js'
import { ncAlarmPanelPort } from '../../../packages/addon-post-analysis/src/notification-center/alarm/alarm-panel-port.js'
import { NotificationCenter } from '../../../packages/addon-post-analysis/src/notification-center/index.js'

/** A message as it left the centre, and the content its row kept. */
export interface CentreSent {
  readonly notification: Pick<Notification, 'title' | 'body' | 'closed'>
  /** The judged content, as JSON; empty when the row has none. */
  readonly content: string
}

const SENSORS: ReadonlyArray<readonly [deviceId: number, name: string]> = [
  [1, 'Barn door'],
  [2, 'Attic window'],
  [3, 'Cellar'],
]
const START = Date.UTC(2027, 0, 4, 3, 0)
const EIGHT = scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 8 * 60 }], 'UTC')

interface Centre {
  readonly center: NotificationCenter
  readonly clock: { now: number }
  sent(): Promise<CentreSent>
}

async function withCentre(
  rule: Partial<NcRuleInput>,
  act: (centre: Centre) => Promise<CentreSent>,
): Promise<CentreSent> {
  const world = makeNcRecords()
  const clock = { now: START }
  const sends: CentreSent['notification'][] = []
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    now: () => clock.now,
    dispatcher: {
      listTargets: async () => [
        {
          id: 'phone',
          addonId: 'personal-devices',
          name: 'phone',
          kind: DOMINEVO_APP_TARGET_KIND,
          enabled: true,
          ownerUserId: 'ann',
        },
      ],
      send: async ({ notification }) => {
        const { title, body, closed } = notification
        sends.push({
          title: title ?? '',
          body: body ?? '',
          ...(closed === undefined ? {} : { closed }),
        })
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Sensor',
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [
      { deviceId: TEST_PANEL_ID, type: DeviceType.AlarmPanel, name: 'Alarm', isCamera: false },
      ...SENSORS.map(([deviceId, name]) => ({
        deviceId,
        type: DeviceType.Sensor,
        name,
        isCamera: false,
      })),
    ],
    readNodeDirectory: async () => ({
      nodes: [{ id: 'hub', name: 'hub', isHub: true, isOnline: true }],
      complete: true,
    }),
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 40,
    readDeviceAlertSettings: () => ({
      batteryLowPercent: 20,
      renotifyMinutes: 0,
      notifyRecovery: true,
    }),
  })
  try {
    await center.start({ evaluation: true })
    await center.whenHydrated()
    await center.buildProvider().createRule({
      caller: { userId: 'admin', isAdmin: true },
      rule: NcRuleInputSchema.parse({
        name: 'Home',
        delivery: 'system-event',
        groupWithinSec: 0,
        targets: [{ targetId: 'phone' }],
        throttle: { cooldownSec: 0, scope: 'rule' },
        ...rule,
      }),
    })
    const sent = async (): Promise<CentreSent> => {
      const rows = () => [...ncTable(world, 'outbox').values()]
      await vi.waitFor(
        () => {
          if (rows().length === 0) throw new Error('nothing was queued')
        },
        { timeout: 5_000 },
      )
      const payload = rows()[0]?.['payload']
      await center.drainNow()
      const [notification] = sends
      if (notification === undefined) throw new Error('nothing was sent')
      const content: unknown =
        typeof payload === 'object' && payload !== null
          ? Reflect.get(payload, 'content')
          : undefined
      return { notification, content: content === undefined ? '' : JSON.stringify(content) }
    }
    return await act({ center, clock, sent })
  } finally {
    await center.stop()
  }
}

/** The state of the house at 08:00, by a rule that sends nothing else. */
export function scheduledSummary(): Promise<CentreSent> {
  return withCentre(
    {
      conditions: { systemEvent: { kinds: ['device-battery-low'] } },
      systemEventDelivery: { mode: 'summary', schedule: EIGHT },
    },
    async ({ center, clock, sent }) => {
      for (const [id] of SENSORS) {
        center.onSystemEvent({
          id: `battery-${String(id)}`,
          timestamp: new Date(clock.now),
          source: { type: 'device', id },
          category: 'device.state-changed',
          data: { deviceId: id, capName: 'battery', slice: { level: 4, lastUpdated: 5_000 } },
        })
      }
      await new Promise<void>((done) => setTimeout(done, 150))
      clock.now = Date.UTC(2027, 0, 4, 8, 0, 30)
      return sent()
    },
  )
}

/** An arm the panel refuses because something is open. */
export function refusedArm(): Promise<CentreSent> {
  return withCentre(
    { conditions: { systemEvent: { kinds: ['alarm-arm-refused'] } } },
    async ({ center, sent }) => {
      const { ctx } = makePanelContext({ announceTargets: [] }, [])
      const panel = new NcAlarmPanelDevice(ctx)
      try {
        center.setAlarmPanel(ncAlarmPanelPort(panel))
        panel.setPublishHook((report) => center.onAlarmPublish(report))
        const announcer = center.alarmArmGuard()
        panel.setArmGuard({
          openings: async () => ({
            open: SENSORS.slice(0, 2).map(([deviceId, name]) => ({
              deviceId,
              name,
              state: 'open',
              controllable: false,
              cap: 'contact',
            })),
            unknown: [],
          }),
          secureOnArm: (devices) => announcer.secureOnArm(devices),
          announceRefusal: (input) => announcer.announceRefusal(input),
          announceCheckFailed: (input) => announcer.announceCheckFailed(input),
        })
        await panel.armWith('away')
        return await sent()
      } finally {
        panel.stopCountdown()
      }
    },
  )
}
