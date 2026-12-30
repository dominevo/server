/**
 * The picture of an energy summary, from the outbox row to the sealed push (planning#1629, D1277):
 * the dispatcher, the wire, the app's own output (direct, or behind a group) and the push service,
 * with nothing faked between them but the relay. Every step copies the attachments, and one that
 * forgets `undrawn` sends the picture to a phone that draws the same figures.
 * An Android phone is registered for calls only (D1337), so nothing of this reaches it.
 *
 * Disarm: drop `undrawn` from any of the copies -> the iPhone case is red.
 */
import {
  makeInMemoryRecords,
  type Notification,
  NotificationSchema,
  NotificationTargetStore,
  type SendResult,
} from '@dominevo/types'
import { describe, expect, it, type Mock, vi } from 'vitest'
import { makeRecordingLogger } from '../../packages/addon-post-analysis/src/pipeline-analytics/__tests__/boot-analytics.js'
import { makeAskWorld } from '../../packages/addon-post-analysis/src/notification-center/__tests__/support/ask-world.js'
import { reportFixture } from '../../packages/addon-post-analysis/src/notification-center/device-report/__tests__/history-fake.js'
import { buildDeviceReportOutboxInputs } from '../../packages/addon-post-analysis/src/notification-center/device-report/device-report-delivery.js'
import { NcTextCatalog } from '../../packages/addon-post-analysis/src/notification-center/text-catalog.js'
import { toWireNotification } from '../../packages/addon-post-analysis/src/notification-center/wire-attachment.js'
import {
  groupRecordKinds,
  groupTargetKind,
} from '../../packages/system/src/builtins/core-notifier/group-descriptor.js'
import { createGroupNotificationOutputProvider } from '../../packages/system/src/builtins/core-notifier/group-notification-output.js'
import { MemberLedger } from '../../packages/system/src/builtins/core-notifier/member-ledger.js'
import {
  openEnvelope,
  phoneKey,
  spyLogger,
} from '../../packages/system/src/builtins/personal-devices/__tests__/push-test-support.js'
import { buildAppNotificationOutput } from '../../packages/system/src/builtins/personal-devices/notify/app-notification-output.js'
import {
  appTargetId,
  dominevoAppTargetKind,
} from '../../packages/system/src/builtins/personal-devices/notify/app-target-kind.js'
import { PersonalPushService } from '../../packages/system/src/builtins/personal-devices/push/personal-push-service.js'
import { personalDevicePushRecordKinds } from '../../packages/system/src/builtins/personal-devices/push/push-record-kinds.js'
import { PushRegistrationStore } from '../../packages/system/src/builtins/personal-devices/push/push-registration-store.js'
import type { RelayClient } from '../../packages/system/src/builtins/personal-devices/push/relay-client.js'

const ADDON = 'provider-personal-devices'
const DEVICE = 31
const T0 = 1_800_000_000_000
const PICTURE = `art_${'P'.repeat(22)}`
/** The first app version that draws a whole content, and one before it. */
const DRAWS_ALL = '0.1.222'
const DRAWS_LESS = '0.1.200'
const key = phoneKey()

/** What the centre hands to the notifier for the row of a report, to a phone or to its group. */
async function handed(toGroup: boolean): Promise<Notification> {
  const world = makeAskWorld()
  const phone = world.targets[0]
  if (phone === undefined) throw new Error('no phone')
  if (toGroup) {
    const { ownerUserId: _owner, liveGrant: _live, ...plain } = phone
    world.targets = [phone, { ...plain, id: 'grp-1', kind: 'group', memberIds: [phone.id] }]
  }
  await world.outbox.enqueue(
    buildDeviceReportOutboxInputs({
      texts: new NcTextCatalog({ language: 'en' }),
      logger: makeRecordingLogger([]),
      ruleId: 'rule-1',
      ruleName: 'Energy',
      deviceId: 7,
      deviceName: 'Hybrid',
      scheduleWindow: { startMs: 0, endMs: 1_000 },
      windowHours: 24,
      report: reportFixture(),
      timezone: 'UTC',
      targets: [{ targetId: toGroup ? 'grp-1' : phone.id }],
      priority: 3,
      keepInFrontMin: 5,
      chart: { artifactId: PICTURE, mime: 'image/png', name: 'energy-summary.png' },
    }),
  )
  await world.outbox.drainOnce()
  await world.outbox.idle()
  const sent = world.sends[0]?.notification
  if (sent === undefined) throw new Error('nothing was sent')
  return NotificationSchema.parse(toWireNotification(sent))
}

interface Phone {
  readonly push: PersonalPushService
  readonly relay: { readonly send: Mock<RelayClient['send']> }
  readonly app: ReturnType<typeof buildAppNotificationOutput>
}

/** The push as the phone opens it. */
async function pushed(toGroup: boolean, appVersion = DRAWS_ALL): Promise<string> {
  const { relay } = await phoneThatGot('ios', toGroup, appVersion)
  const call = relay.send.mock.calls[0]
  if (call === undefined) throw new Error('nothing was pushed')
  return JSON.stringify(openEnvelope(call[0].payload.e, key.privateKey))
}

async function phoneThatGot(
  platform: 'ios' | 'android',
  toGroup: boolean,
  appVersion = DRAWS_ALL,
): Promise<Phone> {
  const memory = makeInMemoryRecords(ADDON, { now: () => T0 })
  await memory.records.declare(personalDevicePushRecordKinds)
  await memory.records.declare(groupRecordKinds)
  const relay = {
    send: vi.fn<RelayClient['send']>(async () => ({ kind: 'sent' })),
    revoke: vi.fn<RelayClient['revoke']>(async () => 'revoked'),
  }
  const push = new PersonalPushService({
    logger: spyLogger(),
    store: PushRegistrationStore.of(memory.records),
    relay,
    relayBaseUrl: 'https://relay.example.com',
    hubId: async () => '5b0c2f0e-9a1c-4f55-8e0a-3d1f6a7b9c10',
    device: (id) => ({ deviceId: id, installationId: 'install-1', appVersion }),
    ownerOf: async () => 'ann',
    emit: () => undefined,
    now: () => T0,
  })
  await push.registerPush({
    caller: { userId: 'ann', isAdmin: false },
    deviceId: DEVICE,
    installationId: 'install-1',
    platform,
    appId: 'app.dominevo.viewer',
    environment: 'production',
    ...(platform === 'ios' ? { apnsToken: 'ab'.repeat(32) } : { fcmToken: 'f'.repeat(64) }),
    publicKeyJwk: key.jwk,
    keyFingerprint: 'fingerprint-1',
    relay: {
      relayDeviceId: '11111111-1111-4111-8111-111111111111',
      sendCredential: `rdc_${'c'.repeat(43)}`,
    },
  })
  const app = buildAppNotificationOutput({
    addonId: ADDON,
    logger: spyLogger(),
    send: (deviceId, notification, face) => push.send(deviceId, notification, face),
  })
  const notification = await handed(toGroup)
  const targetId = appTargetId(DEVICE)
  if (!toGroup) {
    await app.send({ targetId, notification })
  } else {
    // The group names its member as the hub does: by the id the app registered.
    const { memberAttachments = {}, ...rest } = notification
    const groups = NotificationTargetStore.of(memory.records, 'core-notifier', groupRecordKinds, [
      groupTargetKind(),
    ])
    await groups.upsert({
      id: 'grp-1',
      name: 'Home',
      kind: 'group',
      addonId: 'core-notifier',
      enabled: true,
      config: { members: [{ targetId }] },
    })
    const { provider } = createGroupNotificationOutputProvider({
      store: groups,
      listTargets: async () => ({
        targets: [
          { id: targetId, name: 'Phone', kind: 'dominevo-app', addonId: ADDON, enabled: true },
        ],
        unreadable: [],
      }),
      listMemberKinds: async () => [
        { kind: 'dominevo-app', caps: dominevoAppTargetKind(ADDON).caps },
      ],
      sendToMember: (input): Promise<SendResult> =>
        app.send({
          targetId: input.targetId,
          notification: NotificationSchema.parse(input.notification),
        }),
      readAlarmState: async () => null,
      ledger: new MemberLedger({ now: () => 0 }),
      now: () => 0,
      logger: makeRecordingLogger([]),
    })
    const [own = []] = Object.values(memberAttachments)
    await provider.send({
      targetId: 'grp-1',
      notification: { ...rest, memberAttachments: { [targetId]: own } },
    })
  }
  return { push, relay, app }
}

describe('the picture of what the content draws, from the row to the push', () => {
  it.each([
    ['direct', false],
    ['in a group', true],
  ])('an iPhone that draws the content does not get it (%s)', async (_name, toGroup) => {
    const push = await pushed(toGroup)
    expect(push).toContain('content/dlv_')
    expect(push).not.toContain(PICTURE)
  })

  it.each([
    ['direct', false],
    ['in a group', true],
  ])('an app that does not draw all of it gets it, with the whole text (%s)', async (_name, toGroup) => {
    const push = await pushed(toGroup, DRAWS_LESS)
    expect(push).toContain(PICTURE)
    expect(push).toContain('Battery: charged 5 kWh')
  })

  it.each([
    ['direct', false],
    ['in a group', true],
  ])('a phone registered for calls only gets no notification at all (%s)', async (_name, toGroup) => {
    const { relay } = await phoneThatGot('android', toGroup)
    expect(relay.send).not.toHaveBeenCalled()
  })
})

describe('what a rule keeps in front, from the row to the next push (planning#1636, D1278)', () => {
  it.each([
    ['direct', false],
    ['in a group', true],
  ])('the next everyday one is quiet on that phone (%s)', async (_name, toGroup) => {
    const { push, relay } = await phoneThatGot('ios', toGroup)
    await push.send(DEVICE, { title: 'Later', body: 'Later', priority: 3, category: 'home' })
    const levels = relay.send.mock.calls.map(([sent]) => sent.payload.aps['interruption-level'])
    expect(levels).toEqual(['active', 'passive'])
  })

  it.each([
    [3, 'passive'],
    [4, 'time-sensitive'],
  ])('one an addon raises at priority %i meanwhile arrives as %s', async (priority, level) => {
    const { app, relay } = await phoneThatGot('ios', false)
    const world = makeAskWorld()
    await world.raiseAndSend({ content: undefined, priority })
    const raised = world.sends[0]?.notification
    if (raised === undefined) throw new Error('nothing was raised')
    await app.send({
      targetId: appTargetId(DEVICE),
      notification: NotificationSchema.parse(toWireNotification(raised)),
    })
    const [sent] = relay.send.mock.lastCall ?? []
    expect(relay.send).toHaveBeenCalledTimes(2)
    expect(sent?.payload.aps['interruption-level']).toBe(level)
  })
})
