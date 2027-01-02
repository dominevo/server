/**
 * planning#1557: a silence pressed in a group counts only for the person who pressed it.
 *
 * Driven through the real button mint, the real group fan-out, the real app notifier and the real
 * push builder; the taps go through the real push-action and rule-action handlers, the windows live
 * in the real store and the gate asks the real verdict.
 *
 * Ann owns the group; Bob is only a member of it.
 */
import {
  NC_ALARM_SYSTEM_EVENT_KINDS,
  NOTIFICATION_META_STOPPED_MEMBERS,
  type NcPushActionResult,
  type Target,
} from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { NcActionRefusedError } from '../action-token.js'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcSnoozeGrant } from '../action-token.js'
import { applyGrantedSnooze, snoozePersonOf } from '../granted-actions.js'
import type { NcOutboxEntry } from '../outbox.js'
import { applyPushAction } from '../push-actions.js'
import { createRuleActionHandler } from '../rule-action-plane.js'
import { NcSnoozeStore } from '../snooze-store.js'
import { snoozeCoverage, snoozeVerdict } from '../snooze-verdict.js'
import { rule } from './device-prune-fixtures.js'
import { callPlane, closeAskServers } from './support/ask-world.js'
import { makeNcRecords } from './support/nc-test-deps.js'
import {
  chat,
  group,
  makePhoneWorld,
  type OpenedPush,
  PHONE_NOW,
  type PhoneWorld,
  phone,
} from './support/phone-world.js'

afterEach(closeAskServers)

const CAMERA = 101
const ANN = phone(7, 'ann')
const BOB = phone(8, 'bob')
const RULE = rule('r-gate')
const ALARM_KIND = NC_ALARM_SYSTEM_EVENT_KINDS[0]

function row(id: string): NcOutboxEntry {
  return {
    id,
    ruleId: RULE.id,
    targetId: 'g',
    deviceId: CAMERA,
    recordKind: 'object-event',
    recordId: id,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: PHONE_NOW,
    updatedAt: PHONE_NOW,
    payload: {
      ruleName: RULE.name,
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: { deviceId: CAMERA, className: 'person', zones: [], timestamp: PHONE_NOW },
    },
  }
}

interface SnoozeWorld extends PhoneWorld {
  readonly snoozes: NcSnoozeStore
  /** Send one notification of the rule and say which phones got it. */
  notify(id: string): Promise<readonly OpenedPush[]>
  /** The typed "Silence" button of a push, answered as this person. */
  tap(id: string, userId: string, push: OpenedPush | undefined): Promise<NcPushActionResult>
  /** The "Silence" button of a phone that cannot use typed actions: it runs the pushed code. */
  tapByCode(id: string, userId: string, code: string): Promise<number>
  /** The same button as a signed link: the press proves nobody. */
  pressLink(code: string): Promise<void>
  /** The code behind the first silence button the last send carried. */
  silenceCode(): string
  /** Later: the gate asks this many minutes after the world's fixed hour. */
  passMinutes(minutes: number): void
}

const TWO_PEOPLE: readonly Target[] = [
  ANN,
  BOB,
  group('g', 'ann', [{ targetId: ANN.id }, { targetId: BOB.id }]),
]

interface SnoozeWorldOptions {
  readonly targets?: readonly Target[]
  readonly rule?: typeof RULE
  /** The windows of an earlier world: the same hub, after its list of targets changed. */
  readonly snoozes?: NcSnoozeStore
}

function snoozeWorld(options: SnoozeWorldOptions = {}): SnoozeWorld {
  const rule = options.rule ?? RULE
  let later = 0
  const snoozes =
    options.snoozes ??
    new NcSnoozeStore({
      records: makeNcRecords().records,
      logger: makeSilentLogger(),
      now: () => PHONE_NOW,
    })
  const w = makePhoneWorld({
    rule,
    targets: options.targets ?? TWO_PEOPLE,
    snoozeGate: async (input) =>
      snoozeCoverage({ ...input, at: input.at + later }, (single) =>
        snoozeVerdict(single, {
          activeFor: (query) => snoozes.activeFor(query),
          ruleFor: () => rule,
        }),
      )?.[0]?.verdict.snooze.id ?? null,
  })
  const granted = {
    logger: w.mintHost.logger,
    rules: { get: () => rule },
    actionStepsOf: () => undefined,
    snoozes,
    dispatcher: w.dispatcher,
  }
  return {
    ...w,
    snoozes,
    passMinutes: (minutes) => {
      later = minutes * 60_000
    },
    notify: async (id) => {
      const before = w.pushes.length
      expect(await w.dispatcher.deliver(row(id))).toMatchObject({ ok: true })
      // The members are sent to in parallel: the order they finish in says nothing.
      return w.pushes.slice(before).toSorted((a, b) => a.targetId.localeCompare(b.targetId))
    },
    tap: (id, userId, push) => {
      const value = push?.act.find((a) => a['t'] === 'SNOOZE')?.['v']
      return applyPushAction(
        {
          logger: w.mintHost.logger,
          now: () => PHONE_NOW,
          outbox: { getEntry: async () => row(id), deleteEntry: async () => true },
          deliveryIndex: w.index,
          ruleOf: () => rule,
          snoozeOwnerOf: (targetId) => w.dispatcher.snoozeOwnerOf(targetId),
          applyGrantedSnooze: (grant) => applyGrantedSnooze(granted, grant),
        },
        {
          n: String(push?.plain['n'] ?? w.index.refOf(id)),
          userId,
          type: 'SNOOZE',
          ...(typeof value === 'number' ? { value } : {}),
        },
      )
    },
    tapByCode: async (id, userId, code) => {
      const handler = createRuleActionHandler({
        index: w.index,
        registry: w.tokens,
        run: async (grant) => {
          if (grant.kind !== 'snooze') throw new Error(`not a snooze: ${grant.kind}`)
          await applyGrantedSnooze(granted, grant)
        },
        logger: w.mintHost.logger,
      })
      const path = `/${w.index.refOf(id)}/${code}`
      return (await callPlane(handler, path, userId, { method: 'POST' })).status
    },
    silenceCode: () => {
      // The link behind the button: what the push carries by code when the hub has no public address.
      const link = w.sends.at(-1)?.notification.actions?.find((a) => a.typed?.t === 'SNOOZE')?.url
      return new URL(link ?? '').pathname.split('/').at(-1) ?? ''
    },
    pressLink: async (code) => {
      const claim = w.tokens.claim(code)
      if (!claim.ok || claim.grant.kind !== 'snooze') throw new Error('no silence behind the code')
      await applyGrantedSnooze(granted, claim.grant)
    },
  }
}

const to = (pushes: readonly OpenedPush[]): string[] => pushes.map((p) => p.targetId)
/** In the order `notify` answers in. */
const ids = (...targets: readonly Target[]): string[] =>
  targets.map((t) => t.id).toSorted((a, b) => a.localeCompare(b))

describe('a rule that notifies a group of two people’s phones', () => {
  it('both phones are pushed the silence buttons', async () => {
    const pushes = await snoozeWorld().notify('d1')
    expect(to(pushes)).toEqual([ANN.id, BOB.id])
    for (const push of pushes) {
      expect(push.act.some((a) => a['t'] === 'SNOOZE' && typeof a['v'] === 'number')).toBe(true)
    }
  })

  it('the group’s owner taps Silence: only the owner stops being notified', async () => {
    const w = snoozeWorld()
    const [ann] = await w.notify('d1')
    expect(await w.tap('d1', 'ann', ann)).toMatchObject({ ok: true })
    expect(w.snoozes.list().map((s) => s.userId)).toEqual(['ann'])
    expect(to(await w.notify('d2'))).toEqual([BOB.id])
    expect(
      w.logs.some((l) => l.message === 'group member left out: its person silenced this'),
    ).toBe(true)
  })

  it('the other member taps Silence: only that member stops being notified', async () => {
    const w = snoozeWorld()
    const [, bob] = await w.notify('d1')
    expect(await w.tap('d1', 'bob', bob)).toMatchObject({ ok: true })
    expect(w.snoozes.list().map((s) => s.userId)).toEqual(['bob'])
    expect(to(await w.notify('d2'))).toEqual([ANN.id])
  })

  it('a person the group does not reach cannot silence through it', async () => {
    const w = snoozeWorld()
    const [ann] = await w.notify('d1')
    expect(await w.tap('d1', 'carl', ann)).toEqual({ ok: false, reason: 'not-allowed' })
    expect(w.snoozes.list()).toEqual([])
  })

  it('the other member silences the camera from the app: the group goes on without that member', async () => {
    const w = snoozeWorld()
    await w.snoozes.create({
      userId: 'bob',
      scope: 'device',
      deviceId: CAMERA,
      durationMinutes: 30,
      global: false,
      summary: false,
    })
    expect(to(await w.notify('d1'))).toEqual([ANN.id])
  })

  it('without typed actions the member’s tap opens that member’s own window', async () => {
    const w = snoozeWorld()
    await w.notify('d1')
    expect(await w.tapByCode('d1', 'bob', w.silenceCode())).toBe(200)
    expect(w.snoozes.list().map((s) => s.userId)).toEqual(['bob'])
    expect(to(await w.notify('d2'))).toEqual([ANN.id])
  })

  it('a link pressed by nobody known is refused with its reason: nobody is silenced', async () => {
    const w = snoozeWorld()
    await w.notify('d1')
    const pressed = w.pressLink(w.silenceCode())
    await expect(pressed).rejects.toBeInstanceOf(NcActionRefusedError)
    await expect(pressed).rejects.toThrow(/several people/)
    expect(w.snoozes.list()).toEqual([])
    expect(w.logs.some((l) => l.message === 'snooze refused: the press names nobody')).toBe(true)
    expect(to(await w.notify('d2'))).toEqual([ANN.id, BOB.id])
  })

  it('when everybody silenced it, the row ends as silenced and says so', async () => {
    const w = snoozeWorld()
    const [ann, bob] = await w.notify('d1')
    await w.tap('d1', 'ann', ann)
    await w.tap('d1', 'bob', bob)
    expect(await w.notify('d2')).toEqual([])
    expect(w.logs.some((l) => l.message === 'notification suppressed by snooze')).toBe(true)
  })

  it('the silence ends by the clock: the member is notified again', async () => {
    const w = snoozeWorld()
    const [, bob] = await w.notify('d1')
    await w.tap('d1', 'bob', bob)
    const [window] = w.snoozes.list()
    const minutes = ((window?.expiresAt ?? 0) - (window?.startedAt ?? 0)) / 60_000
    expect(minutes).toBeGreaterThan(1)
    w.passMinutes(minutes - 1)
    expect(to(await w.notify('d2'))).toEqual([ANN.id])
    w.passMinutes(minutes)
    expect(to(await w.notify('d3'))).toEqual([ANN.id, BOB.id])
  })

  it('the others get the same message, buttons included, and the group is told who was left out', async () => {
    const w = snoozeWorld()
    const [ann, bobBefore] = await w.notify('d1')
    await w.tap('d1', 'ann', ann)
    const [bobAfter] = await w.notify('d2')
    // The row keeps who was left out, and for which window: the history and the inbox read it.
    expect(await w.dispatcher.deliver(row('d3'))).toMatchObject({
      ok: true,
      stoppedMembers: [{ targetId: ANN.id, userId: 'ann', snoozeId: w.snoozes.list()[0]?.id }],
    })
    expect(bobAfter?.plain['b']).toEqual(bobBefore?.plain['b'])
    expect(bobAfter?.act.map((a) => [a['t'], a['v']])).toEqual(
      bobBefore?.act.map((a) => [a['t'], a['v']]),
    )
    expect(w.sends.at(-1)?.notification.metadata?.[NOTIFICATION_META_STOPPED_MEMBERS]).toEqual([
      ANN.id,
    ])
  })

  it('a silence an administrator set for everybody on the rule still silences the whole group', async () => {
    const w = snoozeWorld()
    await w.snoozes.create({
      userId: 'admin',
      scope: 'rule',
      ruleId: RULE.id,
      durationMinutes: 30,
      global: true,
      summary: false,
    })
    expect(await w.notify('d1')).toEqual([])
    expect(w.logs.some((l) => l.message === 'notification suppressed by snooze')).toBe(true)
  })

  it('an alarm rule is silenced for nobody, whatever window a member holds', async () => {
    const alarm = rule('r-alarm', { conditions: { systemEvent: { kinds: [ALARM_KIND] } } })
    const w = snoozeWorld({ rule: alarm })
    await w.snoozes.create({
      userId: 'bob',
      scope: 'all',
      durationMinutes: 30,
      global: false,
      summary: false,
    })
    expect(to(await w.notify('d1'))).toEqual([ANN.id, BOB.id])
  })
})

describe('the people behind the phones of a group', () => {
  const ANN_TABLET = phone(9, 'ann')

  it('a person with two phones silences both of them, and only them', async () => {
    const w = snoozeWorld({
      targets: [
        ANN,
        ANN_TABLET,
        BOB,
        group('g', 'ann', [
          { targetId: ANN.id },
          { targetId: ANN_TABLET.id },
          { targetId: BOB.id },
        ]),
      ],
    })
    const pushes = await w.notify('d1')
    expect(pushes).toHaveLength(3)
    expect(await w.tap('d1', 'ann', pushes[0])).toMatchObject({ ok: true })
    expect(to(await w.notify('d2'))).toEqual([BOB.id])
  })

  it('a group of one person’s phones: the link can only be that person’s, so it silences them', async () => {
    const w = snoozeWorld({
      targets: [
        ANN,
        ANN_TABLET,
        group('g', 'ann', [{ targetId: ANN.id }, { targetId: ANN_TABLET.id }]),
      ],
    })
    await w.notify('d1')
    await w.pressLink(w.silenceCode())
    expect(w.snoozes.list().map((s) => s.userId)).toEqual(['ann'])
    expect(await w.notify('d2')).toEqual([])
  })

  it('someone who joins the group later is notified: the silence was never theirs', async () => {
    const first = snoozeWorld()
    const [, bob] = await first.notify('d1')
    await first.tap('d1', 'bob', bob)
    const CARL = phone(10, 'carl')
    const grown = snoozeWorld({
      snoozes: first.snoozes,
      targets: [
        ANN,
        BOB,
        CARL,
        group('g', 'ann', [{ targetId: ANN.id }, { targetId: BOB.id }, { targetId: CARL.id }]),
      ],
    })
    expect(to(await grown.notify('d2'))).toEqual(ids(ANN, CARL))
  })

  it('a member sent to only when another was not reached stays quiet when that one silenced it', async () => {
    const w = snoozeWorld({
      targets: [
        ANN,
        BOB,
        chat('c'),
        group('g', 'ann', [
          { targetId: ANN.id },
          { targetId: BOB.id },
          { targetId: 'c', onlyIfUndelivered: [ANN.id] },
        ]),
      ],
    })
    const [ann] = await w.notify('d1')
    await w.tap('d1', 'ann', ann)
    const sentBefore = w.chats.length
    expect(to(await w.notify('d2'))).toEqual([BOB.id])
    expect(w.chats.length).toBe(sentBefore)
  })
})

describe('whose window a pressed silence opens', () => {
  const grant = (presser?: string): NcSnoozeGrant => ({
    kind: 'snooze',
    id: 'g1',
    ruleId: RULE.id,
    ruleName: RULE.name,
    userId: 'ann',
    ...(presser === undefined ? {} : { presser }),
    minutes: 30,
    deviceId: CAMERA,
    actionId: 'snooze-30',
    targetId: 'g',
    expiresAt: PHONE_NOW,
  })
  const GROUP = { known: true, ownerUserId: 'ann', people: ['ann', 'bob'] } as const

  it.each([
    ['one person’s target, no presser', { known: true, ownerUserId: 'ann' }, undefined, 'ann'],
    ['a group, the presser is reached', GROUP, 'bob', 'bob'],
    ['a group, the presser is not reached', GROUP, 'carl', 'not-reached'],
    ['a group of several people, no presser', GROUP, undefined, 'several-people'],
    ['a group of one person, no presser', { known: true, people: ['bob'] }, undefined, 'bob'],
    [
      'a group nobody is behind',
      { known: true, ownerUserId: 'ann', people: [] },
      undefined,
      'nobody',
    ],
    ['an unreadable target, no presser', { known: false, reason: 'x' }, undefined, 'ann'],
    ['an unreadable target, another presser', { known: false, reason: 'x' }, 'bob', 'unreadable'],
  ] as const)('%s', (_name, read, presser, expected) => {
    const person = snoozePersonOf(read, grant(presser))
    expect(person.ok ? person.userId : person.reason).toBe(expected)
  })
})
