/**
 * A person's stop of a camera inside a notifier group (planning#1504): only the phones of the people
 * who stopped it are left out, the others get the message.
 *
 * Disarm: judge the group on its owner -> "leaves out" fails; drop `stopped` from `settledElsewhere`
 * or `settledRetry` -> the retry case fails; drop `endedByStops` -> "its fallbacks" fails; drop
 * `leftOut` from the inbox writer -> the inbox case fails.
 */
import {
  createEvent,
  type GroupMemberOutcome,
  NOTIFIER_GROUP_KIND,
  retryMembersOf,
  stoppedMembersOf,
  type SystemEvent,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NcSendInput, NcTargetRef } from '../dispatcher.js'
import { stopAtSend } from '../my-device-stop-at-send.js'
import type { NcOutboxEntry } from '../outbox.js'
import {
  cameraIdentities,
  event,
  type Harness,
  type HarnessOptions,
  makeHarness,
  makeLogRecorder,
  rule,
  T0,
} from './grouped-harness.js'
import { ncTable } from './support/nc-test-deps.js'

const ADMIN = { userId: 'admin-42', isAdmin: true }
const ALICE = { userId: 'alice', isAdmin: false, features: [], viewableDevices: [104, 105] }
const BOB = { ...ALICE, userId: 'bob' }
const PHONE = { addonId: 'notifiers', kind: 'ntfy', enabled: true }
const TARGETS: readonly NcTargetRef[] = [
  { ...PHONE, id: 'alice-phone', name: 'a', ownerUserId: 'alice' },
  { ...PHONE, id: 'bob-phone', name: 'b', ownerUserId: 'bob' },
  { ...PHONE, id: 'hall', name: 'h' },
  {
    ...PHONE,
    id: 'family',
    name: 'f',
    kind: NOTIFIER_GROUP_KIND,
    // Its owner stopped nothing for the others.
    ownerUserId: 'alice',
    memberIds: ['alice-phone', 'bob-phone', 'hall'],
  },
  {
    ...PHONE,
    id: 'couple',
    name: 'c',
    kind: NOTIFIER_GROUP_KIND,
    memberIds: ['alice-phone', 'bob-phone'],
  },
]

/** What the group output answers: `stopped` for the members named so, `sent` for the others. */
function answered(
  input: NcSendInput,
  unsent: ReadonlySet<string> = new Set(),
): { success: boolean; members: GroupMemberOutcome[] } {
  const group = TARGETS.find(({ id }) => id === input.targetId)
  const stopped = stoppedMembersOf(input.notification.metadata)
  const named = retryMembersOf(input.notification.metadata)
  const members = (group?.memberIds ?? []).map((targetId): GroupMemberOutcome => {
    if (stopped.has(targetId)) return { targetId, status: 'skipped', reason: 'stopped' }
    if (named !== undefined && !named.has(targetId)) {
      return { targetId, status: 'skipped', reason: 'already-delivered' }
    }
    return unsent.has(targetId)
      ? { targetId, status: 'failed', error: 'offline', neverLeft: true }
      : { targetId, status: 'sent' }
  })
  return { success: members.some(({ status }) => status === 'sent'), members }
}

const live: Harness[] = []

afterEach(async () => {
  await Promise.all(live.splice(0).map(({ center }) => center.stop()))
})

async function boot(
  targetId: string,
  options: HarnessOptions = {},
  overrides: Record<string, unknown> = {},
): Promise<Harness> {
  const h = makeHarness({
    targets: TARGETS,
    listDeviceIdentities: async () => cameraIdentities(104, 105),
    answer: async (input) => answered(input),
    ...options,
  })
  live.push(h)
  await h.center.start({ evaluation: true })
  await h.center.whenHydrated()
  await h.center.buildProvider().createRule({
    caller: ADMIN,
    rule: rule({ groupingSec: undefined, targets: [{ targetId }], ...overrides }),
  })
  return h
}

function stop(h: Harness, caller: typeof ALICE, deviceId = 104) {
  return h.center.buildProvider().setMyDeviceStop({ deviceId, stopped: true, caller })
}

async function person(h: Harness): Promise<void> {
  h.center.onObjectEventPersisted(event({ deviceId: 104 }))
  await h.settle()
  await h.tick(T0 + 30_000)
}

async function history(h: Harness) {
  const { entries } = await h.center
    .buildProvider()
    .getHistory({ caller: ADMIN, filter: { limit: 50 } })
  return entries
}

const leftOut = (h: Harness) =>
  h.sends.map((s) => [...stoppedMembersOf(s.notification.metadata)].toSorted())

describe('a group with a person who stopped the camera', () => {
  it('leaves out their phone only; the history names it, and the line carries the camera', async () => {
    const h = await boot('family')
    await stop(h, ALICE)
    await person(h)

    expect(leftOut(h)).toEqual([['alice-phone']])
    const [row] = await history(h)
    expect(row).toMatchObject({ status: 'sent', stoppedTargetIds: ['alice-phone'] })
    expect(row?.stoppedByRecipient).toBeUndefined()
    const lines = h.linesOf('group member left out: its person stopped this camera')
    expect(lines.map((l) => [l.tags, l.meta['targetId']])).toEqual([
      [{ deviceId: 104 }, 'alice-phone'],
    ])
  })

  it('ends as stopped, with no send, when every member stopped it; not while one is nobody’s', async () => {
    const h = await boot('couple')
    await stop(h, ALICE)
    await stop(h, BOB)
    await person(h)
    expect(h.sends).toEqual([])
    expect((await history(h)).map((e) => e.stoppedByRecipient)).toEqual([true])

    const withHall = await boot('family')
    await stop(withHall, ALICE)
    await stop(withHall, BOB)
    await person(withHall)
    expect(leftOut(withHall)).toEqual([['alice-phone', 'bob-phone']])
  })

  it('ends as stopped when what was left were its fallbacks', async () => {
    const h = await boot('couple', {
      answer: async () => ({
        success: false,
        members: [
          { targetId: 'alice-phone', status: 'skipped', reason: 'stopped' },
          { targetId: 'bob-phone', status: 'skipped', reason: 'escalation-not-needed' },
        ],
      }),
    })
    await stop(h, ALICE)
    await person(h)
    await h.tick(T0 + 600_000)
    expect(h.sends).toHaveLength(1)
    expect((await history(h)).map((e) => e.stoppedByRecipient)).toEqual([true])
  })

  it('a retry is for the phone that missed it, and the row still says who was left out', async () => {
    let first = true
    const h = await boot('family', {
      answer: async (input) => {
        const unsent = first ? new Set(['bob-phone']) : undefined
        first = false
        return answered(input, unsent)
      },
    })
    await stop(h, ALICE)
    await person(h)
    await h.tick(T0 + 600_000)

    expect(h.sends).toHaveLength(2)
    expect([...(retryMembersOf(h.sends[1]?.notification.metadata) ?? [])]).toEqual(['bob-phone'])
    const [row] = await history(h)
    expect(row).toMatchObject({ status: 'sent', stoppedTargetIds: ['alice-phone'] })
    // Everybody who was to get it did: the row covers the rule it replaces.
    expect(JSON.stringify([...ncTable(h.world, 'outbox').values()])).toContain('deliveredAt')
  })

  it('a burst loses only the cameras EVERY member stopped', async () => {
    const online = (deviceId: number) => status('device.online', deviceId)
    const offline = (deviceId: number) => status('device.offline', deviceId)
    for (const [people, titles] of [
      [[ALICE], ['2 devices offline']],
      [[ALICE, BOB], [expect.not.stringContaining('2 devices')]],
    ] as const) {
      const h = await boot(
        'couple',
        {},
        {
          delivery: 'system-event',
          conditions: { systemEvent: { kinds: ['device-offline'] } },
          groupWithinSec: 5,
          throttle: { cooldownSec: 0, scope: 'rule-device' },
        },
      )
      for (const who of people) await stop(h, who)
      for (const id of [104, 105]) h.center.onSystemEvent(online(id))
      await new Promise((resolve) => setTimeout(resolve, 30))
      await h.settle()
      for (const id of [104, 105]) h.center.onSystemEvent(offline(id))
      await vi.waitFor(() => expect(ncTable(h.world, 'outbox').size).toBe(2))
      await h.tick(T0 + 6_000)
      expect(h.sends.map((s) => s.notification.title)).toEqual(titles)
      expect(leftOut(h)).toEqual([[]])
    }
  })

  it('a burst about stopped cameras only leaves that person out', async () => {
    const h = await boot(
      'couple',
      {},
      {
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['device-offline'] } },
        groupWithinSec: 5,
        throttle: { cooldownSec: 0, scope: 'rule-device' },
      },
    )
    for (const id of [104, 105]) await stop(h, ALICE, id)
    for (const id of [104, 105]) h.center.onSystemEvent(status('device.online', id))
    await new Promise((resolve) => setTimeout(resolve, 30))
    await h.settle()
    for (const id of [104, 105]) h.center.onSystemEvent(status('device.offline', id))
    await vi.waitFor(() => expect(ncTable(h.world, 'outbox').size).toBe(2))
    await h.tick(T0 + 6_000)
    expect(h.sends.map((s) => s.notification.title)).toEqual(['2 devices offline'])
    expect(leftOut(h)).toEqual([['alice-phone']])
  })
})

function status(category: 'device.online' | 'device.offline', deviceId: number): SystemEvent {
  return createEvent(category, { type: 'device', id: deviceId }, { deviceId, providerId: 'p' })
}

describe('stopAtSend', () => {
  it('a member that cannot be read is not left out, and the line says so', async () => {
    const recorder = makeLogRecorder()
    const family = TARGETS[3]
    if (family === undefined) throw new Error('no group')
    const row: NcOutboxEntry = {
      id: 'r:e:family',
      ruleId: 'r',
      targetId: 'family',
      deviceId: 104,
      recordKind: 'object-event',
      recordId: 'e',
      payload: {
        ruleName: 'r',
        delivery: 'immediate',
        priority: 3,
        media: 'best',
        subject: {
          deviceId: 104,
          trackId: 't',
          eventId: 'e',
          className: 'person',
          zones: [],
          timestamp: 1,
        },
      },
      status: 'pending',
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: 0,
      updatedAt: 0,
    }
    const result = await stopAtSend(
      {
        host: {
          stops: { isStopped: () => true, isStoppedByAnyone: () => true },
          ruleFor: () => null,
          logger: recorder.logger,
        },
        resolveTarget: async (id) => {
          if (id === 'alice-phone') throw new Error('catalog down')
          return TARGETS.find((target) => target.id === id) ?? null
        },
      },
      row,
      family,
    )
    expect(result).toMatchObject({ kind: 'send', target: { stoppedMemberIds: ['bob-phone'] } })
    const [line] = recorder.lines.filter(({ level }) => level === 'warn')
    expect(line).toMatchObject({ tags: { deviceId: 104 }, meta: { memberId: 'alice-phone' } })
  })
})
