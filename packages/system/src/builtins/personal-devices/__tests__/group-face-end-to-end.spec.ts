/**
 * A group's image reaches the sealed push of a phone member (planning#1442).
 *
 * The whole path with nothing faked between the stored group and the relay request: the group's
 * record read through `NotificationTargetStore.getById`, the group fan-out, the `dominevo-app`
 * output, the push service and the sealed plaintext the phone opens.
 *
 * Disarm: see the notes on each case.
 */
import {
  type IScopedLogger,
  makeInMemoryRecords,
  type Notification,
  NotificationSchema,
  NotificationTargetStore,
  type SendResult,
  type Target,
  type TargetKindCaps,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { groupRecordKinds, groupTargetKind } from '../../core-notifier/group-descriptor.js'
import { createGroupNotificationOutputProvider } from '../../core-notifier/group-notification-output.js'
import { MemberLedger } from '../../core-notifier/member-ledger.js'
import { buildAppNotificationOutput } from '../notify/app-notification-output.js'
import { appTargetId, dominevoAppTargetKind } from '../notify/app-target-kind.js'
import { PersonalPushService } from '../push/personal-push-service.js'
import { personalDevicePushRecordKinds } from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import type { RelayClient, RelaySendOutcome } from '../push/relay-client.js'
import { openEnvelope, phoneKey, spyLogger } from './push-test-support.js'

const ADDON = 'provider-personal-devices'
const DEVICE = 31
const T0 = 1_800_000_000_000
const key = phoneKey()
const IMAGE = {
  artifactId: `art_${'a'.repeat(22)}`,
  original: { artifactId: `art_${'b'.repeat(22)}`, crop: { x: 0, y: 0, size: 1 } },
}
const LEGACY_IMAGE = { hash: '0123456789ab', mime: 'image/png' }

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

const NOTIFICATION: Notification = {
  title: 'Door',
  body: 'Papa is back',
  format: 'text',
  priority: 3,
  deliveryRef: 'dlv_Aa0Bb1Cc2Dd3Ee4Ff5Gg6H',
}

async function run(
  groupConfig: Record<string, unknown>,
  notification: Notification = NOTIFICATION,
) {
  const memory = makeInMemoryRecords(ADDON, { now: () => T0 })
  await memory.records.declare(personalDevicePushRecordKinds)
  await memory.records.declare(groupRecordKinds)
  const relay = {
    send: vi.fn<RelayClient['send']>(async () => ({ kind: 'sent' }) as RelaySendOutcome),
    revoke: vi.fn<RelayClient['revoke']>(async () => 'revoked' as const),
  }
  const push = new PersonalPushService({
    logger: spyLogger(),
    store: PushRegistrationStore.of(memory.records),
    relay,
    relayBaseUrl: 'https://relay.example.com',
    hubId: async () => '5b0c2f0e-9a1c-4f55-8e0a-3d1f6a7b9c10',
    device: (id) => ({ deviceId: id, installationId: 'install-1', appVersion: '0.1.222' }),
    ownerOf: async () => 'alice',
    ownerIsAdmin: async () => false,
    emit: () => undefined,
    now: () => T0,
  })
  await push.registerPush({
    caller: { userId: 'alice', isAdmin: false },
    deviceId: DEVICE,
    installationId: 'install-1',
    platform: 'ios',
    appId: 'app.dominevo.viewer',
    environment: 'production',
    apnsToken: 'ab'.repeat(32),
    publicKeyJwk: key.jwk,
    keyFingerprint: 'fingerprint-1',
    relay: {
      relayDeviceId: '11111111-1111-4111-8111-111111111111',
      sendCredential: `rdc_${'c'.repeat(43)}`,
    },
  })
  const appOutput = buildAppNotificationOutput({
    addonId: ADDON,
    logger: spyLogger(),
    send: (deviceId, notification, face) => push.send(deviceId, notification, face),
  })
  const phone = appTargetId(DEVICE)
  const groups = NotificationTargetStore.of(memory.records, 'core-notifier', groupRecordKinds, [
    groupTargetKind(),
  ])
  const group: Target = {
    id: 'g-1',
    name: 'Famiglia',
    kind: 'group',
    addonId: 'core-notifier',
    enabled: true,
    config: { ...groupConfig, members: [{ targetId: phone }] },
  }
  await groups.upsert(group)
  const caps: TargetKindCaps = dominevoAppTargetKind(ADDON).caps
  const { provider } = createGroupNotificationOutputProvider({
    store: groups,
    listTargets: async () => ({
      targets: [{ id: phone, name: 'Phone', kind: 'dominevo-app', addonId: ADDON, enabled: true }],
      unreadable: [],
    }),
    listMemberKinds: async () => [{ kind: 'dominevo-app', caps }],
    sendToMember: (input): Promise<SendResult> =>
      appOutput.send({
        targetId: input.targetId,
        // the cap call parses its input
        notification: NotificationSchema.parse(input.notification),
      }),
    readAlarmState: async () => null,
    ledger: new MemberLedger({ now: () => 0 }),
    now: () => 0,
    logger: quiet,
  })
  const result = await provider.send({ targetId: group.id, notification })
  const sealed = relay.send.mock.calls.map((call) =>
    openEnvelope(call[0].payload.e, key.privateKey),
  )
  return { result, sealed }
}

describe('a group with an image, fanned out to a phone', () => {
  it('seals bid and the artifact image of the group', async () => {
    const { result, sealed } = await run({ glyph: 'home', color: '#10B981', image: IMAGE })
    expect(result.success).toBe(true)
    expect(sealed).toHaveLength(1)
    expect(sealed[0]).toMatchObject({
      bid: 'g-1',
      bn: 'Famiglia',
      bi: `artifact:${IMAGE.artifactId}`,
      bc: '#10B981',
    })
  })

  it('an image alone, with no glyph, is still a face', async () => {
    const { sealed } = await run({ image: IMAGE })
    expect(sealed[0]).toMatchObject({ bid: 'g-1', bi: `artifact:${IMAGE.artifactId}` })
  })

  it('a legacy {hash, mime} image is no face: it seals no image and no asset reference', async () => {
    const { sealed } = await run({ glyph: 'home', image: LEGACY_IMAGE })
    expect(sealed[0]).toMatchObject({ bid: 'g-1', bi: 'glyph:home' })
    expect(JSON.stringify(sealed[0])).not.toContain('asset:')
  })
})

describe('a list fanned out to a phone (planning#1607)', () => {
  it('is sealed with its closed lines, not with the whole text', async () => {
    const { sealed } = await run(
      { glyph: 'home' },
      {
        ...NOTIFICATION,
        body: 'every row of the list',
        content: `content/${NOTIFICATION.deliveryRef}`,
        // The hub registered a delivery for this member, so it may open the content.
        memberAttachments: { [appTargetId(DEVICE)]: [] },
        closed: { title: 'Doors · 5', body: 'Front\nand 4 more' },
      },
    )
    expect(sealed[0]).toMatchObject({ tit: 'Doors · 5', bdy: 'Front\nand 4 more' })
    expect(JSON.stringify(sealed[0])).not.toContain('every row of the list')
  })
})
