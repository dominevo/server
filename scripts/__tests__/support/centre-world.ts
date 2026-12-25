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
import { NcDeliveryIndex } from '../../../packages/addon-post-analysis/src/notification-center/delivery-index.js'
import { NotificationCenter } from '../../../packages/addon-post-analysis/src/notification-center/index.js'

/** A message as it left the centre, and the content its row kept. */
export interface CentreSent {
  readonly notification: Pick<Notification, 'title' | 'body' | 'closed'>
  /** The judged content, as JSON; empty when the row has none. */
  readonly content: string
  /** The message was sent with that content: a phone draws it. */
  readonly draws: boolean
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
  const sends: (CentreSent['notification'] & Pick<Notification, 'content'>)[] = []
  const blobs = new Map<string, Buffer>()
  const center = new NotificationCenter({
    // No picture is taken here; without its store the centre keeps no content either.
    reviewBlobs: {
      write: async () => undefined,
      read: async () => Buffer.alloc(0),
      delete: async () => undefined,
    },
    contentBlobs: {
      write: async (id, bytes) => void blobs.set(id, bytes),
      read: async (id) => {
        const held = blobs.get(id)
        if (held === undefined) throw new Error('missing')
        return held
      },
      delete: async (id) => void blobs.delete(id),
    },
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    now: () => clock.now,
    dispatcher: {
      deliveryIndex: new NcDeliveryIndex(() => clock.now),
      listTargets: async () => [
        {
          id: 'phone',
          addonId: 'personal-devices',
          name: 'phone',
          kind: DOMINEVO_APP_TARGET_KIND,
          enabled: true,
          ownerUserId: 'ann',
          liveGrant: true,
        },
      ],
      send: async ({ notification }) => {
        const { title, body, closed, content } = notification
        sends.push({
          title: title ?? '',
          body: body ?? '',
          ...(closed === undefined ? {} : { closed }),
          ...(content === undefined ? {} : { content }),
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
      const [send] = sends
      if (send === undefined) throw new Error('nothing was sent')
      const { content: reference, ...notification } = send
      const content: unknown =
        typeof payload === 'object' && payload !== null
          ? Reflect.get(payload, 'content')
          : undefined
      return {
        notification,
        content: content === undefined ? '' : JSON.stringify(content),
        draws: reference !== undefined,
      }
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

/** Words of the operator's own, by the key of the text they stand for. */
type OwnTexts = Readonly<Record<string, string>>

/** An arm the panel refuses because something is open. */
export const refusedArm = (own: OwnTexts = {}): Promise<CentreSent> =>
  arm('alarm-arm-refused', own, SENSORS.slice(0, 2))

/** The panel armed over three devices, the last of which has its notifications off. */
export const armedAroundMuted = (own: OwnTexts = {}): Promise<CentreSent> =>
  arm('alarm-armed', own, [])

function arm(
  kind: 'alarm-arm-refused' | 'alarm-armed',
  own: OwnTexts,
  openings: typeof SENSORS,
): Promise<CentreSent> {
  return withCentre(
    { conditions: { systemEvent: { kinds: [kind] } } },
    async ({ center, sent }) => {
      await center.textCatalogEditor.setOverrides('en', own)
      const rules = center.buildProvider()
      await rules.createRule({
        caller: { userId: 'admin', isAdmin: true },
        rule: NcRuleInputSchema.parse({
          name: 'Watch',
          delivery: 'device-event',
          targets: [{ targetId: 'phone' }],
          conditions: {
            devices: SENSORS.map(([id]) => id),
            deviceState: { deviceId: TEST_PANEL_ID, states: ['armed_away'] },
          },
        }),
      })
      await rules.setDeviceMuted({ deviceId: 3, muted: true })
      const { ctx } = makePanelContext({ announceTargets: [], exitDelaySec: 0 }, [])
      const panel = new NcAlarmPanelDevice(ctx)
      try {
        center.setAlarmPanel(ncAlarmPanelPort(panel))
        panel.setPublishHook((report) => center.onAlarmPublish(report))
        const announcer = center.alarmArmGuard()
        panel.setArmGuard({
          openings: async () => ({
            open: openings.map(([deviceId, name]) => ({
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
