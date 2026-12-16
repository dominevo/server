/**
 * A phone's mute of a scope (a group id, or a category id) silences a per-phone push
 * (planning#1259 S2.2). Disarm: drop the mute check before `send` and the muted phone is pushed.
 */
import type { Notification } from '@dominevo/types'
import { NOTIFICATION_CATEGORY_SPECS, NOTIFICATION_META_GROUP_ID } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildAppNotificationOutput } from '../notify/app-notification-output.js'
import { appTargetId } from '../notify/app-target-kind.js'
import { PhoneMuteStore } from '../notify/phone-mutes.js'
import type { PushSendResult } from '../push/personal-push-service.js'
import { spyLogger } from './push-test-support.js'

const NOW = 10_000

function rig(initial: Record<number, Record<string, { until: number | null }>>) {
  const blobs = new Map<number, Record<string, unknown>>(
    Object.entries(initial).map(([id, mutes]) => [Number(id), { groupMutes: mutes }]),
  )
  const store = new PhoneMuteStore({
    settings: {
      listDeviceStoreIds: async () => [...blobs.keys()],
      readDeviceStoreBatch: async (ids) =>
        new Map(ids.map((id) => [id, blobs.get(id) ?? {}] as const)),
      writeDeviceStore: async (id, patch) => {
        blobs.set(id, { ...blobs.get(id), ...patch })
      },
    },
    logger: spyLogger(),
    now: () => NOW,
  })
  const send = vi.fn(async (): Promise<PushSendResult> => ({ status: 'sent', trimmed: false }))
  const provider = buildAppNotificationOutput({
    addonId: 'provider-personal-devices',
    logger: spyLogger(),
    send,
    mutes: store,
  })
  return { store, send, provider, blobs }
}

const GROUPED: Notification = {
  title: 'Deploy',
  body: 'ok',
  format: 'text',
  priority: 3,
  metadata: { [NOTIFICATION_META_GROUP_ID]: 'grp-1' },
}

describe('per-phone push and the phone mute', () => {
  it('a phone that muted the group gets no push and the send reports it skipped', async () => {
    const { store, send, provider } = rig({ 31: { 'grp-1': { until: null } } })
    await store.load()
    const out = await provider.send({ targetId: appTargetId(31), notification: GROUPED })
    expect(send).not.toHaveBeenCalled()
    expect(out).toMatchObject({ success: true, skipped: 'recipient-muted' })
  })

  it('a mute that expired sends, and another phone is not affected', async () => {
    const { store, send, provider } = rig({
      31: { 'grp-1': { until: NOW - 1 } },
      32: { 'grp-1': { until: NOW + 5_000 } },
    })
    await store.load()
    const expired = await provider.send({ targetId: appTargetId(31), notification: GROUPED })
    expect(expired.skipped).toBeUndefined()
    expect(send).toHaveBeenCalledTimes(1)
    const live = await provider.send({ targetId: appTargetId(32), notification: GROUPED })
    expect(live.skipped).toBe('recipient-muted')
    const other = await provider.send({ targetId: appTargetId(33), notification: GROUPED })
    expect(other.skipped).toBeUndefined()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('with no group id the category id is the scope', async () => {
    const { store, send, provider } = rig({
      31: { [NOTIFICATION_CATEGORY_SPECS.alarm.id]: { until: null } },
    })
    await store.load()
    const out = await provider.send({
      targetId: appTargetId(31),
      notification: { ...GROUPED, metadata: undefined, category: 'alarm' },
    })
    expect(out.skipped).toBe('recipient-muted')
    expect(send).not.toHaveBeenCalled()
  })

  it('setting a mute writes the device store and off removes it', async () => {
    const { store, blobs } = rig({})
    await store.set(31, 'grp-1', { mode: 'forever' })
    expect(blobs.get(31)).toEqual({ groupMutes: { 'grp-1': { until: null } } })
    expect(store.readAt(31, 'grp-1')).toEqual({ muted: true, until: null })
    await store.set(31, 'grp-1', { mode: 'off' })
    expect(store.readAt(31, 'grp-1')).toEqual({ muted: false, until: null })
    expect(blobs.get(31)).toEqual({ groupMutes: {} })
  })
})
