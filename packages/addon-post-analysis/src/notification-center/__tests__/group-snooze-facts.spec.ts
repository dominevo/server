/**
 * planning#1557: what a snooze does TODAY on a rule that notifies a group of two people's phones.
 *
 * A record of the facts, not of a wish: no assertion here says the behaviour is right. Driven through
 * the real button mint, the real group fan-out, the real app notifier and the real push builder; the
 * taps go through the real push-action and rule-action handlers, the windows live in the real store
 * and the gate asks the real verdict.
 *
 * Ann owns the group; Bob is only a member of it.
 */
import type { NcPushActionResult } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { applyGrantedSnooze } from '../granted-actions.js'
import type { NcOutboxEntry } from '../outbox.js'
import { applyPushAction } from '../push-actions.js'
import { createRuleActionHandler } from '../rule-action-plane.js'
import { NcSnoozeStore } from '../snooze-store.js'
import { snoozeCoverage, snoozeVerdict } from '../snooze-verdict.js'
import { rule } from './device-prune-fixtures.js'
import { callPlane, closeAskServers } from './support/ask-world.js'
import { makeNcRecords } from './support/nc-test-deps.js'
import {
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
}

function snoozeWorld(): SnoozeWorld {
  const snoozes = new NcSnoozeStore({
    records: makeNcRecords().records,
    logger: makeSilentLogger(),
    now: () => PHONE_NOW,
  })
  const w = makePhoneWorld({
    rule: RULE,
    targets: [ANN, BOB, group('g', 'ann', [{ targetId: ANN.id }, { targetId: BOB.id }])],
    snoozeGate: async (input) =>
      snoozeCoverage(input, (single) =>
        snoozeVerdict(single, {
          activeFor: (query) => snoozes.activeFor(query),
          ruleFor: () => RULE,
        }),
      )?.[0]?.verdict.snooze.id ?? null,
  })
  const granted = {
    logger: w.mintHost.logger,
    rules: { get: () => RULE },
    actionStepsOf: () => undefined,
    snoozes,
  }
  return {
    ...w,
    snoozes,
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
          ruleOf: () => RULE,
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
  }
}

const to = (pushes: readonly OpenedPush[]): string[] => pushes.map((p) => p.targetId)

describe('a rule that notifies a group of two people’s phones', () => {
  it('both phones are pushed the silence buttons', async () => {
    const pushes = await snoozeWorld().notify('d1')
    expect(to(pushes)).toEqual([ANN.id, BOB.id])
    for (const push of pushes) {
      expect(push.act.some((a) => a['t'] === 'SNOOZE' && typeof a['v'] === 'number')).toBe(true)
    }
  })

  it('the group’s owner taps Silence: the next notification reaches NOBODY', async () => {
    const w = snoozeWorld()
    const [ann] = await w.notify('d1')
    expect(await w.tap('d1', 'ann', ann)).toEqual({ ok: true })
    expect(w.snoozes.list().map((s) => s.userId)).toEqual(['ann'])
    expect(await w.notify('d2')).toEqual([])
    expect(w.logs.some((l) => l.message === 'notification suppressed by snooze')).toBe(true)
  })

  it('the other member taps Silence: the tap is REFUSED and both keep being notified', async () => {
    const w = snoozeWorld()
    const [, bob] = await w.notify('d1')
    expect(await w.tap('d1', 'bob', bob)).toEqual({ ok: false, reason: 'not-allowed' })
    expect(w.snoozes.list()).toEqual([])
    expect(to(await w.notify('d2'))).toEqual([ANN.id, BOB.id])
  })

  it('the other member silences the camera from the app: the window opens and silences nobody, him included', async () => {
    const w = snoozeWorld()
    await w.snoozes.create({
      userId: 'bob',
      scope: 'device',
      deviceId: CAMERA,
      durationMinutes: 30,
      global: false,
      summary: false,
    })
    expect(to(await w.notify('d1'))).toEqual([ANN.id, BOB.id])
  })

  it('without typed actions the other member’s tap opens the OWNER’s window: it reaches nobody again', async () => {
    const w = snoozeWorld()
    await w.notify('d1')
    // The link behind the same button: what the push carries by code when the hub has no public address.
    const link = w.sends[0]?.notification.actions?.find((a) => a.typed?.t === 'SNOOZE')?.url ?? ''
    const code = new URL(link).pathname.split('/').at(-1) ?? ''
    expect(await w.tapByCode('d1', 'bob', code)).toBe(200)
    expect(w.snoozes.list().map((s) => s.userId)).toEqual(['ann'])
    expect(await w.notify('d2')).toEqual([])
  })
})
