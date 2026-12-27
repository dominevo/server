/**
 * planning#1589: a notification about something an addon limits reaches only the people the addon
 * allows, whatever way it was made (a raise, a rule on an event, a grouped summary).
 *
 * Disarm, one per gate:
 *  - return `open` from `NcAudienceGate.judge` -> every "never reaches" spec fails;
 *  - judge an unowned target like an owned one that is allowed -> "a shared target" fails;
 *  - drop the narrowing of `memberIds` -> "a group with one barred member" fails;
 *  - drop `concerns` from the group window subject -> "a grouped summary" fails;
 *  - freeze the first answer on the row and reuse it -> "a retry after the limit changed" fails;
 *  - drop the time bound -> "an addon that never answers" fails;
 *  - drop the `subjectIds: []` of a raise with no subject and the roster read -> "no subject" fails;
 *  - drop `mayReadRow` from the inbox writer or the own history -> the inbox / history specs fail;
 *  - drop the `audience` filter of `mediaReaders` -> "the stored picture" fails;
 *  - drop `judged` from the dead or the retried row -> "a row that failed" fails;
 *  - drop `markUnstatedSubject` from the intake -> "ends before any send" fails;
 *  - drop the roster's own wait or its cached answer -> "a roster that" fails;
 *  - drop `withoutSubjectWords` -> "the administrators' history" fails.
 */
import {
  barredMembersOf,
  createEvent,
  EventCategory,
  NcRuleInputSchema,
  NOTIFIER_GROUP_KIND,
  retryMembersOf,
  type InMemoryRecords,
  type ListedAddonEventKind,
  type NotificationAudienceInput,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcSendInput, NcTargetRef } from '../dispatcher.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort, ncTable } from './support/nc-test-deps.js'

const LIBRARY = 'library'
const CALLER = { userId: 'root', isAdmin: true }
const PHONE = { addonId: 'notifiers', kind: 'push', enabled: true }
const TARGETS: readonly NcTargetRef[] = [
  { ...PHONE, id: 'phone-ann', name: 'Ann', ownerUserId: 'ann' },
  { ...PHONE, id: 'phone-kid', name: 'Kid', ownerUserId: 'kid' },
  { ...PHONE, id: 'phone-root', name: 'Root', ownerUserId: 'root' },
  { ...PHONE, id: 'hall', name: 'Hall speaker' },
  {
    ...PHONE,
    id: 'family',
    name: 'Family',
    kind: NOTIFIER_GROUP_KIND,
    memberIds: ['phone-ann', 'phone-kid', 'hall'],
  },
]
const READY: ListedAddonEventKind = {
  addonId: LIBRARY,
  id: `${LIBRARY}/ready`,
  nodeId: 'hub',
  kind: 'ready',
  label: { key: 'library:ready', en: 'Ready' },
  group: 'addons',
  noise: false,
  payload: { type: 'object', properties: { title: { type: 'string' } } },
}

interface Sent {
  readonly targetId: string
  readonly title?: string
  readonly body: string
  readonly members?: readonly string[]
  readonly barred?: readonly string[]
}

interface World {
  readonly center: NotificationCenter
  readonly records: InMemoryRecords
  readonly sent: Sent[]
  readonly asked: { readonly addonId: string; readonly input: NotificationAudienceInput }[]
  readonly logged: string[]
  readonly clock: { now: number }
  /** Per person, the ids hidden from them. */
  hidden: Record<string, readonly string[]>
  known: readonly string[]
  answer: 'ok' | 'throws' | 'hangs'
  declares: boolean
  roster: 'ok' | 'throws' | 'hangs'
  sends: 'ok' | 'fails'
}

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
  vi.useRealTimers()
})

async function open(roster: World['roster'] = 'ok', declares = true): Promise<World> {
  const records = makeNcRecords()
  const silent = makeSilentLogger()
  const logged: string[] = []
  const logger = {
    ...silent,
    child: () => logger,
    info: (message: string, extras?: unknown) =>
      void logged.push(`${message} ${JSON.stringify(extras)}`),
    warn: (message: string, extras?: unknown) =>
      void logged.push(`${message} ${JSON.stringify(extras)}`),
  }
  const world: World = {
    records,
    logged,
    sent: [],
    asked: [],
    clock: { now: 1_800_000_000_000 },
    hidden: { kid: ['film-r', 'series-r'] },
    known: ['film-r', 'film-g', 'series-r', 'ep-1'],
    answer: 'ok',
    declares,
    roster,
    sends: 'ok',
    center: new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: records.records,
      logger,
      now: () => world.clock.now,
      pruneWindows: ncPruneWindowsPort(),
      ownHistoryIdKey: async () => 'audience-test-key',
      dispatcher: {
        sleep: async () => {},
        listTargets: async () => TARGETS,
        send: async (input: NcSendInput) => {
          if (world.sends === 'fails') return { success: false, error: 'relay down' }
          const members = retryMembersOf(input.notification.metadata)
          const barred = barredMembersOf(input.notification.metadata)
          world.sent.push({
            targetId: input.targetId,
            title: input.notification.title,
            body: input.notification.body,
            ...(members !== undefined ? { members: [...members] } : {}),
            ...(barred.size > 0 ? { barred: [...barred] } : {}),
          })
          return { success: true }
        },
        getMediaForOwner: async () => [],
        getDeviceName: async () => null,
      },
      raise: {
        describeArtifact: async () => null,
        listAddons: async () => {
          if (world.roster === 'throws') throw new Error('roster down')
          if (world.roster === 'hangs') return new Promise(() => {})
          return [
            { id: LIBRARY, name: 'Library', asksAudience: world.declares },
            { id: 'agenda', name: 'Agenda' },
          ]
        },
        whoMaySee: async (addonId, input) => {
          world.asked.push({ addonId, input })
          if (addonId !== LIBRARY) throw new Error('no provider')
          if (world.answer === 'throws') throw new Error('store unreachable')
          if (world.answer === 'hangs') return new Promise(() => {})
          if (input.ids.some((id) => !world.known.includes(id))) return { userIds: [] }
          return {
            userIds: input.userIds.filter(
              (user) => !input.ids.some((id) => world.hidden[user]?.includes(id) === true),
            ),
          }
        },
      },
      listUsers: async () => ['root', 'ann', 'kid'].map((id) => ({ id, isAdmin: id === 'root' })),
      listAddonEventKinds: async () => [READY],
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      drainIntervalMs: 3_600_000,
      ruleReloadIntervalMs: 3_600_000,
    }),
  }
  centers.push(world.center)
  await world.center.start({ evaluation: true })
  await world.center.whenHydrated()
  return world
}

const rows = (world: World) => [...(ncTable(world.records, 'outbox')?.values() ?? [])]
const drain = (world: World) => world.center.runDrainTickForTest()

async function raise(
  world: World,
  targetId: string,
  ids: readonly string[] | undefined,
  callerAddonId = LIBRARY,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const answer = await world.center.buildSendProvider()?.raise(
    Object.assign(
      {
        occurrenceKey: `new:${targetId}`,
        recipients: [{ kind: 'target' as const, targetId }],
        title: 'Secret Film',
        body: 'Secret Film is ready',
        ...(ids !== undefined ? { subject: { ids: [...ids] } } : {}),
      },
      extra,
      { callerAddonId },
    ),
  )
  expect(answer?.results[0]?.status).toBe('queued')
}

const historyOf = async (world: World, userId: string) =>
  (
    await world.center.listOwnHistory(async () => TARGETS.map((target) => target.id), {
      viewerUserId: userId,
      limit: 50,
    })
  ).entries

/** No word of the film left anywhere the hub stores or logs. */
function expectErased(world: World): void {
  expect(JSON.stringify(rows(world))).not.toContain('Secret')
  expect(rows(world).map((row) => row['status'])).toEqual(rows(world).map(() => 'deleted'))
  expect(world.logged.join('\n')).not.toContain('Secret')
}

describe('a raise about what an addon limits', () => {
  it('reaches a person who may see it, after one question about everybody', async () => {
    const world = await open()
    await raise(world, 'phone-ann', ['film-r'])
    await drain(world)
    expect(world.sent.map((sent) => sent.targetId)).toEqual(['phone-ann'])
    expect(world.asked).toEqual([
      { addonId: LIBRARY, input: { ids: ['film-r'], userIds: ['root', 'ann', 'kid'] } },
    ])
  })

  it('never reaches a person who may not: no push, no history, one line with rule, reason and count', async () => {
    const world = await open()
    await raise(world, 'phone-kid', ['film-g', 'film-r'])
    await drain(world)
    expect(world.sent).toEqual([])
    expectErased(world)
    expect(await historyOf(world, 'root')).toEqual([])
    const lines = world.logged.filter((line) => line.startsWith('notification not sent'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('"ruleId":"addon:library"')
    expect(lines[0]).toContain('"reason":"barred"')
    expect(lines[0]).toContain('"barred":1')
  })

  it('an administrator is held to the same answer', async () => {
    const world = await open()
    world.hidden = { root: ['film-r'] }
    await raise(world, 'phone-root', ['film-r'])
    await drain(world)
    expect(world.sent).toEqual([])
    expectErased(world)
  })

  it('a group with one barred member: the others get it, by name', async () => {
    const world = await open()
    await raise(world, 'family', ['film-r'])
    await drain(world)
    // The speaker nobody owns is heard by the barred person too.
    expect(world.sent).toMatchObject([
      { targetId: 'family', members: ['phone-ann'], barred: ['phone-kid', 'hall'] },
    ])
    expect((await historyOf(world, 'ann')).map((entry) => entry.title)).toEqual(['Secret Film'])
    expect(await historyOf(world, 'kid')).toEqual([])
    expect(await historyOf(world, 'root')).toHaveLength(1)
  })

  it('a shared target gets it only when everybody may see it', async () => {
    const world = await open()
    await raise(world, 'hall', ['film-r'])
    await drain(world)
    expect(world.sent).toEqual([])
    world.hidden = {}
    await raise(world, 'hall', ['film-r'], LIBRARY, { occurrenceKey: 'again' })
    await drain(world)
    expect(world.sent.map((sent) => sent.targetId)).toEqual(['hall'])
  })

  it('a retry after the limit changed asks again', async () => {
    const world = await open()
    world.sends = 'fails'
    await raise(world, 'phone-ann', ['film-r'])
    await drain(world)
    expect(rows(world)[0]).toMatchObject({ status: 'pending' })
    world.sends = 'ok'
    world.hidden = { ann: ['film-r'] }
    world.clock.now += 60_000
    await drain(world)
    expect(world.sent).toEqual([])
    expectErased(world)
  })

  it('an unknown id reaches nobody', async () => {
    const world = await open()
    await raise(world, 'phone-ann', ['film-g', 'gone'])
    await drain(world)
    expect(world.sent).toEqual([])
    expectErased(world)
  })

  it('no subject from an addon that must state one reaches nobody', async () => {
    const world = await open()
    await raise(world, 'phone-ann', undefined)
    expect(await historyOf(world, 'ann')).toEqual([])
    await drain(world)
    expect(world.sent).toEqual([])
    expectErased(world)
    expect(world.logged.some((line) => line.includes('"reason":"no-subject"'))).toBe(true)
  })

  it('a row queued before the addon declared the check is judged by what is installed now', async () => {
    const world = await open()
    world.declares = false
    await raise(world, 'phone-ann', undefined, LIBRARY, { notBefore: world.clock.now + 600_000 })
    world.declares = true
    world.clock.now += 700_000
    await drain(world)
    expect(world.sent).toEqual([])
    expectErased(world)
  })

  it('an addon that does not declare the check is sent as before, and asked nothing', async () => {
    const world = await open()
    await raise(world, 'phone-kid', undefined, 'agenda')
    await drain(world)
    expect(world.sent.map((sent) => sent.targetId)).toEqual(['phone-kid'])
    expect(world.asked).toEqual([])
    expect((await historyOf(world, 'kid')).map((entry) => entry.title)).toEqual(['Secret Film'])
  })

  it('an error is asked again, a group too, and ends erased when no answer comes', async () => {
    const world = await open()
    world.answer = 'throws'
    await raise(world, 'phone-ann', ['film-r'])
    await raise(world, 'family', ['film-r'])
    await drain(world)
    expect(world.sent).toEqual([])
    expect(rows(world).map((row) => row['status'])).toEqual(['pending', 'pending'])
    // Unjudged, so no reader is told it waits.
    expect(await historyOf(world, 'ann')).toEqual([])
    world.answer = 'ok'
    world.clock.now += 60_000
    await drain(world)
    expect(world.sent.map((sent) => sent.targetId).toSorted()).toEqual(['family', 'phone-ann'])

    world.answer = 'throws'
    await raise(world, 'phone-ann', ['film-r'], LIBRARY, { occurrenceKey: 'never' })
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await drain(world)
      world.clock.now += 600_000
    }
    expect(rows(world).filter((row) => row['status'] === 'deleted')).toHaveLength(1)
    expect(world.sent).toHaveLength(2)
  })

  it('an addon that never answers holds the send for a bounded time and lets nobody through', async () => {
    const world = await open()
    world.answer = 'hangs'
    await raise(world, 'phone-ann', ['film-r'])
    vi.useFakeTimers()
    const drained = drain(world)
    await vi.advanceTimersByTimeAsync(5_100)
    await drained
    expect(world.sent).toEqual([])
    expect(rows(world)[0]).toMatchObject({ status: 'pending', attempts: 1 })
  })

  for (const roster of ['hangs', 'throws'] as const) {
    it(`a roster that ${roster} is answered by the last one read`, async () => {
      const world = await open()
      await raise(world, 'phone-ann', undefined, 'agenda', {
        occurrenceKey: 'agenda',
        notBefore: world.clock.now + 600_000,
      })
      // Queued before the library declared the check, so only the roster can end it.
      world.declares = false
      world.clock.now += 61_000
      await raise(world, 'phone-ann', undefined, LIBRARY, { notBefore: world.clock.now + 600_000 })
      world.declares = true
      world.clock.now += 61_000
      await raise(world, 'phone-ann', ['film-g'], LIBRARY, {
        occurrenceKey: 'read',
        notBefore: world.clock.now + 6_000_000,
      })
      world.roster = roster
      world.clock.now += 700_000
      vi.useFakeTimers()
      const drained = drain(world)
      await vi.advanceTimersByTimeAsync(4_900)
      await drained
      expect(world.sent.map((sent) => sent.targetId)).toEqual(['phone-ann'])
      expect(world.logged.filter((line) => line.includes('"reason":"no-subject"'))).toHaveLength(1)
    })

    it(`a roster that ${roster} since the start stops no row that states no subject`, async () => {
      vi.useFakeTimers()
      const opening = open(roster)
      await vi.advanceTimersByTimeAsync(20_000)
      const world = await opening
      const raising = raise(world, 'phone-kid', undefined, 'agenda')
      await vi.advanceTimersByTimeAsync(5_000)
      await raising
      const drained = drain(world)
      await vi.advanceTimersByTimeAsync(4_900)
      await drained
      expect(world.sent.map((sent) => sent.targetId)).toEqual(['phone-kid'])
      expect(world.logged.some((line) => line.startsWith('notification sent unchecked'))).toBe(true)
    })

    it(`a roster that ${roster} since the start opens nothing that states a subject`, async () => {
      vi.useFakeTimers()
      const opening = open(roster)
      await vi.advanceTimersByTimeAsync(20_000)
      const world = await opening
      world.answer = 'throws'
      const raising = raise(world, 'phone-kid', ['film-r'])
      await vi.advanceTimersByTimeAsync(5_000)
      await raising
      const drained = drain(world)
      await vi.advanceTimersByTimeAsync(4_900)
      await drained
      expect(world.sent).toEqual([])
      expect(rows(world)[0]).toMatchObject({ status: 'pending', attempts: 1 })
    })
  }

  it('a row that failed or waits for a retry is still read by who may see it', async () => {
    const world = await open()
    world.sends = 'fails'
    await raise(world, 'phone-ann', ['film-r'])
    await drain(world)
    expect(rows(world)[0]).toMatchObject({ status: 'pending' })
    expect((await historyOf(world, 'ann')).map((entry) => entry.title)).toEqual(['Secret Film'])
    expect(await historyOf(world, 'kid')).toEqual([])
    // Another limit before the last attempt: the ended row keeps the answer of THAT attempt.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (rows(world)[0]?.['attempts'] === 7) {
        world.hidden = { kid: ['film-r'], root: ['film-r'] }
      }
      world.clock.now += 600_000
      await drain(world)
    }
    expect(rows(world)[0]).toMatchObject({ status: 'dead', payload: { audience: ['ann'] } })
    expect((await historyOf(world, 'ann')).map((entry) => entry.title)).toEqual(['Secret Film'])
    expect(await historyOf(world, 'kid')).toEqual([])
  })

  it('getSupport says the subject is honoured', async () => {
    const world = await open()
    expect(await world.center.buildSendProvider()?.getSupport({})).toEqual({
      subject: true,
      blocks: true,
    })
  })

  it('the caller decides who is asked: an addon id a field names is not read', async () => {
    const world = await open()
    // `agenda` provides no check. Claiming to be the library in the body changes nothing.
    await raise(world, 'phone-ann', ['film-g'], 'agenda', { addonId: LIBRARY })
    await drain(world)
    expect(world.asked.map((question) => question.addonId)).toEqual(['agenda'])
    expect(world.sent).toEqual([])
  })

  it('the inbox of a group member who may not see it stays empty', async () => {
    const world = await open()
    await raise(world, 'family', ['film-r'])
    await drain(world)
    const inbox = [...(ncTable(world.records, 'inbox')?.values() ?? [])]
    expect(inbox.map((row) => row['userId'])).toEqual(['ann'])
  })

  it("the administrators' history says it was sent, without the words", async () => {
    const world = await open()
    await raise(world, 'phone-ann', ['film-r'])
    await drain(world)
    const { entries } = await world.center
      .buildProvider()
      .getHistory({ caller: { userId: 'admin', isAdmin: true }, filter: { limit: 10 } })
    expect(entries).toMatchObject([{ targetId: 'phone-ann', status: 'sent', ruleName: 'Library' }])
    expect(JSON.stringify(entries)).not.toContain('Secret')
  })
})

describe('a rule on the event of an addon that limits', () => {
  const ready = (title: string, ids: readonly string[] | undefined) =>
    createEvent(
      EventCategory.AddonEvent,
      { type: 'addon', id: LIBRARY, addonId: LIBRARY },
      {
        kind: 'ready',
        payload: { title },
        label: READY.label,
        noise: false,
        ...(ids !== undefined ? { subject: { ids: [...ids] } } : {}),
      },
    )

  async function rule(world: World, targetIds: readonly string[], extra = {}): Promise<void> {
    await world.center.buildProvider().createRule({
      caller: CALLER,
      rule: NcRuleInputSchema.parse({
        name: 'Now ready',
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['addon-event'], addonEventKinds: [READY.id] } },
        targets: targetIds.map((targetId) => ({ targetId })),
        template: { title: '{{payload_title}}', body: '{{payload_title}} is ready' },
        media: { image: 'none' },
        throttle: { cooldownSec: 0, scope: 'rule' },
        ...extra,
      }),
    })
  }

  const queued = (world: World, count: number) =>
    vi.waitFor(() => expect(rows(world)).toHaveLength(count), { timeout: 2_000 })

  /** Past any grouping window, however long the default is. */
  async function settle(world: World): Promise<void> {
    await drain(world)
    world.clock.now += 120_000
    await drain(world)
    await drain(world)
  }

  it('reaches who may see it and never who may not', async () => {
    const world = await open()
    await rule(world, ['phone-ann', 'phone-kid'])
    world.center.onSystemEvent(ready('Secret Film', ['film-r']))
    await queued(world, 2)
    await settle(world)
    expect(world.sent).toMatchObject([{ targetId: 'phone-ann', title: 'Secret Film' }])
    expect(await historyOf(world, 'kid')).toEqual([])
    const { entries } = await world.center
      .buildProvider()
      .getHistory({ caller: { userId: 'admin', isAdmin: true }, filter: { limit: 10 } })
    expect(entries).toHaveLength(1)
    expect(JSON.stringify(entries)).not.toContain('Secret')
  })

  it('a grouped summary is read only by who may see every title in it', async () => {
    const world = await open()
    await rule(world, ['phone-ann', 'phone-kid'], { groupWithinSec: 10 })
    world.center.onSystemEvent(ready('Secret Film', ['film-r']))
    world.center.onSystemEvent(ready('Open Film', ['film-g']))
    await queued(world, 4)
    await settle(world)
    expect(world.sent.map((sent) => sent.targetId)).toEqual(['phone-ann'])
    expect(await historyOf(world, 'kid')).toEqual([])
    expect((await historyOf(world, 'ann')).length).toBeGreaterThan(0)
    const kept = rows(world).filter((row) => row['targetId'] === 'phone-kid')
    expect(JSON.stringify(kept)).not.toContain('Film')
  })

  it('an event with no subject, or one that does not parse, reaches nobody', async () => {
    const world = await open()
    await rule(world, ['phone-ann'])
    world.center.onSystemEvent(ready('Secret Film', undefined))
    world.center.onSystemEvent(ready('Secret Film', []))
    await queued(world, 2)
    await settle(world)
    expect(world.sent).toEqual([])
    expect(world.asked).toEqual([])
  })

  it('an event with no subject that ends before any send keeps no words for a reader', async () => {
    const world = await open()
    await rule(world, ['phone-ann'])
    world.center.onSystemEvent(ready('Secret Film', undefined))
    await queued(world, 1)
    // Never drained: the row is read as it was queued.
    expect(await historyOf(world, 'ann')).toEqual([])
    const { entries } = await world.center
      .buildProvider()
      .getHistory({ caller: { userId: 'admin', isAdmin: true }, filter: { limit: 10 } })
    expect(entries).toHaveLength(1)
    expect(JSON.stringify(entries)).not.toContain('Secret')
  })

  it('an addon that declares nothing goes on as before', async () => {
    const world = await open('ok', false)
    await rule(world, ['phone-kid'])
    world.center.onSystemEvent(ready('Secret Film', undefined))
    await queued(world, 1)
    await settle(world)
    expect(world.sent.map((sent) => sent.targetId)).toEqual(['phone-kid'])
  })
})
