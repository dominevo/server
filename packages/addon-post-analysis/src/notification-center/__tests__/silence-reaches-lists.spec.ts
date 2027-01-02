/**
 * A person's silence of a device reaches the lists that person gets (D1352): the device is left
 * out of the list folded from a burst, the list says how many were left out, and everybody else
 * still gets it whole. A list with nothing left is not sent. A window on the device a list is
 * merely filed under silences no list.
 * Disarm: drop `isRowSilenced` from the group window -> the first two cases fail; ask the send
 * gate about the list's own `deviceId` -> the last case fails.
 */
import { createEvent, DeviceType, NcRuleInputSchema, type SystemEvent } from '@dominevo/types'
import type { InMemoryRecords } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { NC_SYSTEM_DEVICE_ID } from '../rule-engine.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const phoneOf = (name: string): NcTargetRef => ({
  id: `tgt-${name}`,
  addonId: 'notifiers',
  name: `${name}-phone`,
  kind: 'ntfy',
  enabled: true,
  ownerUserId: `user-${name}`,
})
const PHONES = [phoneOf('bob'), phoneOf('ann')]
const DEVICES = [3395, 3502, 560] as const
const BASE = Date.UTC(2026, 10, 12, 8, 23, 20)
const ADMIN = { userId: 'admin', isAdmin: true }
const BOB = { userId: 'user-bob', isAdmin: false }

interface Sent {
  readonly targetId: string
  readonly title: string
  readonly body: string
}

interface Box {
  readonly center: NotificationCenter
  readonly world: InMemoryRecords
  readonly sent: Sent[]
  readonly clock: { now: number }
}

const centers: NotificationCenter[] = []

afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
})

function sentOf(input: unknown): Sent | null {
  if (typeof input !== 'object' || input === null) return null
  if (!('notification' in input) || !('targetId' in input)) return null
  const { notification, targetId } = input
  if (typeof notification !== 'object' || notification === null) return null
  if (!('title' in notification) || !('body' in notification)) return null
  const { title, body } = notification
  return typeof title === 'string' && typeof body === 'string' && typeof targetId === 'string'
    ? { targetId, title, body }
    : null
}

function liveness(deviceId: number, online: boolean): SystemEvent {
  return createEvent(
    online ? 'device.online' : 'device.offline',
    { type: 'device', id: deviceId },
    { deviceId, providerId: 'reolink' },
  )
}

const outboxSize = (world: InMemoryRecords): number => ncTable(world, 'outbox')?.size ?? 0

async function start(): Promise<Box> {
  const world = makeNcRecords()
  const clock = { now: BASE - 60_000 }
  const sent: Sent[] = []
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    now: () => clock.now,
    dispatcher: {
      sleep: async () => {},
      listTargets: async () => PHONES,
      send: async (input) => {
        const notification = sentOf(input)
        if (notification !== null) sent.push(notification)
        return { success: true }
      },
      getMediaForOwner: async () => [],
      getDeviceName: async (deviceId) => String(deviceId),
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () =>
      DEVICES.map((deviceId) => ({
        deviceId,
        type: DeviceType.Camera,
        name: `Cam ${deviceId}`,
        isCamera: true,
      })),
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: true })
  await center.whenHydrated()
  await center.buildProvider().createRule({
    caller: ADMIN,
    rule: NcRuleInputSchema.parse({
      name: 'Devices',
      delivery: 'system-event',
      conditions: { systemEvent: { kinds: ['device-offline', 'device-online'] } },
      targets: PHONES.map(({ id }) => ({ targetId: id })),
      media: { image: 'none' },
      throttle: { cooldownSec: 0, scope: 'rule-device' },
    }),
  })
  for (const deviceId of DEVICES) center.onSystemEvent(liveness(deviceId, true))
  await new Promise((resolve) => setTimeout(resolve, 30))
  await center.runDrainTickForTest()
  expect(outboxSize(world)).toBe(0)
  return { center, world, sent, clock }
}

/** Every device goes offline in one burst; the window closes and the queue drains. */
async function burst(box: Box, devices: readonly number[] = DEVICES): Promise<void> {
  box.clock.now = BASE
  for (const deviceId of devices) box.center.onSystemEvent(liveness(deviceId, false))
  await vi.waitFor(() => expect(outboxSize(box.world)).toBe(devices.length * PHONES.length), {
    timeout: 2_000,
  })
  box.clock.now = BASE + 5_000
  await box.center.runDrainTickForTest()
}

const silence = (box: Box, deviceId: number) =>
  box.center.createSnooze({ scope: 'device', deviceId, durationMinutes: 60, summary: false }, BOB)

const forPhone = (box: Box, name: string): readonly Sent[] =>
  box.sent.filter(({ targetId }) => targetId === `tgt-${name}`)

describe('a silence reaches the lists of the person who set it', () => {
  it('leaves the silenced device out of their list, says so, and nobody else loses it', async () => {
    const box = await start()
    await silence(box, 3395)
    await burst(box)

    const [bob] = forPhone(box, 'bob')
    expect(forPhone(box, 'bob')).toHaveLength(1)
    expect(bob?.title).toBe('2 devices offline')
    expect(bob?.body).not.toContain('3395')
    expect(bob?.body).toContain('3502')
    expect(bob?.body).toContain('1 more is not listed: you silenced it')

    const [ann] = forPhone(box, 'ann')
    expect(forPhone(box, 'ann')).toHaveLength(1)
    expect(ann?.title).toBe('3 devices offline')
    expect(ann?.body).toContain('3395')
    expect(ann?.body).not.toContain('not listed')
  })

  it('sends them nothing when every device of the burst is silenced', async () => {
    const box = await start()
    for (const deviceId of DEVICES) await silence(box, deviceId)
    await burst(box)

    expect(forPhone(box, 'bob')).toHaveLength(0)
    expect(forPhone(box, 'ann').map(({ title }) => title)).toEqual(['3 devices offline'])
  })

  it('one device left is an ordinary notice about it, not a list', async () => {
    const box = await start()
    await silence(box, 3395)
    await burst(box, [3395, 3502])

    const [bob, ...more] = forPhone(box, 'bob')
    expect(more).toEqual([])
    expect(bob?.body).toContain('3502')
    expect(bob?.body).not.toContain('not listed')
    expect(forPhone(box, 'ann').map(({ title }) => title)).toEqual(['2 devices offline'])
  })

  it('a window on the device a list is filed under silences no list', async () => {
    const box = await start()
    await silence(box, NC_SYSTEM_DEVICE_ID)
    await burst(box)

    expect(forPhone(box, 'bob').map(({ title }) => title)).toEqual(['3 devices offline'])
  })
})
