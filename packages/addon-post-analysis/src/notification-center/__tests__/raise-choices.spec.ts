/**
 * planning#1504: a raise freezes its choices, and only a person's own app is sent them.
 *
 * Disarm, one per gate:
 *  - drop `choices` from the frozen raise in `plan` -> "the app is sent one button per choice" and
 *    "after a restart" fail;
 *  - drop the duplicate-id check of `plan` -> "two choices with one id" fails (rows are queued);
 *  - add the buttons for every target in `buildRaised` -> "another notifier" and "a group" fail;
 *  - drop the left-out line -> the log assertions of those two fail;
 *  - register a delivery that offers choices as any other -> "kept for its day" fails (lost),
 *    and "does not leave before its delivery is stored" fails;
 *  - wait for the index write of a group that offers choices -> "a group that offers choices" fails.
 */
import { NOTIFICATION_FIELDS } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { DELIVERY_INDEX_MAX } from '../delivery-index.js'
import { raiseOf, raiseRuleId } from '../raise/raise-row.js'
import {
  ASK_ADDON,
  appTarget,
  closeAskServers,
  makeAskWorld,
  raiseInput,
  stamped,
} from './support/ask-world.js'
import { ncTable } from './support/nc-test-deps.js'

afterEach(closeAskServers)

const CHOICES = [
  { id: 'h1', label: 'In 1 hour' },
  { id: 'tomorrow', label: 'Tomorrow morning', icon: 'snooze' },
]
const BUTTONS = [
  { id: 'choice-h1', label: 'In 1 hour', code: 'c.h1', mode: 'background' },
  {
    id: 'choice-tomorrow',
    label: 'Tomorrow morning',
    icon: 'snooze',
    code: 'c.tomorrow',
    mode: 'background',
  },
]
const toAnn = { recipients: [{ kind: 'target', targetId: 'phone-ann' }], content: undefined }

describe('choices on a raised notification (planning#1504)', () => {
  it('the app is sent one button per choice, with a code and no link', async () => {
    const world = makeAskWorld()
    // The fields a kind with buttons delivers: the filter must let a raised row's buttons through.
    world.targets = [{ ...appTarget('phone-ann', 'ann'), fields: NOTIFICATION_FIELDS }]
    await world.raiseAndSend({ ...toAnn, choices: CHOICES })
    expect(world.sends).toHaveLength(1)
    expect(world.sends[0]?.notification.actions).toEqual(BUTTONS)
    expect(world.logs.filter((line) => line.message === 'raised choices left out')).toEqual([])
  })

  it('a raise with no choices sends no button', async () => {
    const world = makeAskWorld()
    await world.raiseAndSend(toAnn)
    expect(world.sends[0]?.notification.actions).toBeUndefined()
  })

  it('another notifier gets the words alone, and a line says the choices were left out', async () => {
    const world = makeAskWorld()
    world.targets = [
      { id: 'chat-ann', addonId: 'notifiers', name: 'chat', kind: 'chat', enabled: true },
      // An app-shaped kind that is nobody's own registers no delivery: it gets none either.
      { ...appTarget('wall', 'ann'), ownerUserId: undefined },
    ]
    await world.raiseAndSend({
      ...toAnn,
      recipients: [
        { kind: 'target', targetId: 'chat-ann' },
        { kind: 'target', targetId: 'wall' },
      ],
      choices: CHOICES,
    })
    expect(world.sends).toHaveLength(2)
    for (const send of world.sends) {
      expect(send.notification.actions).toBeUndefined()
      expect(send.notification.title).toBe('Time to practise')
    }
    const left = world.logs.filter((line) => line.message === 'raised choices left out')
    expect(left).toHaveLength(2)
    expect(JSON.stringify(left)).toContain('"targetId":"chat-ann"')
    expect(JSON.stringify(left)).toContain('"targetId":"wall"')
    expect(JSON.stringify(left)).not.toContain('In 1 hour')
  })

  it('a group gets no button, whoever its members are', async () => {
    const world = makeAskWorld()
    world.targets = [
      appTarget('phone-ann', 'ann'),
      { ...appTarget('family', 'ann'), kind: 'group', memberIds: ['phone-ann'] },
    ]
    await world.raiseAndSend({
      ...toAnn,
      recipients: [{ kind: 'target', targetId: 'family' }],
      choices: CHOICES,
    })
    expect(world.sends).toHaveLength(1)
    expect(world.sends[0]?.notification.actions).toBeUndefined()
    const left = world.logs.filter((line) => line.message === 'raised choices left out')
    expect(left).toHaveLength(1)
    expect(JSON.stringify(left)).toContain('"targetId":"family"')
  })

  it('raising the key again with other choices is a duplicate: the first choices are sent', async () => {
    const world = makeAskWorld()
    const raise = (choices: unknown) =>
      world.provider.raise(
        stamped(
          raiseInput({
            occurrenceKey: 'practice:1',
            recipients: [{ kind: 'target', targetId: 'phone-ann' }],
            title: 'Time to practise',
            body: 'das Haus',
            choices,
          }),
          ASK_ADDON,
        ),
      )
    const first = await raise(CHOICES)
    const second = await raise([{ id: 'never', label: 'Never' }])
    expect(first.results.map((r) => r.status)).toEqual(['queued'])
    expect(second.results.map((r) => r.status)).toEqual(['duplicate'])
    await world.outbox.drainOnce()
    await world.outbox.idle()
    expect(world.sends).toHaveLength(1)
    expect(world.sends[0]?.notification.actions).toEqual(BUTTONS)
  })

  it('two choices with one id refuse the raise for every recipient, and no row is written', async () => {
    const world = makeAskWorld()
    const answer = await world.provider.raise(
      stamped(
        raiseInput({
          occurrenceKey: 'practice:1',
          recipients: [
            { kind: 'user', userId: 'ann' },
            { kind: 'user', userId: 'bob' },
          ],
          title: 'Time to practise',
          body: 'das Haus',
          choices: [
            { id: 'h1', label: 'In 1 hour' },
            { id: 'h1', label: 'Later' },
          ],
        }),
        ASK_ADDON,
      ),
    )
    expect(answer.results).toEqual([
      { recipient: 0, status: 'refused', reason: 'bad-choices' },
      { recipient: 1, status: 'refused', reason: 'bad-choices' },
    ])
    expect(world.outbox.raisedPendingCount(raiseRuleId(ASK_ADDON))).toBe(0)
  })

  it('after a restart the stored row still holds its choices, and the app is sent them', async () => {
    const before = makeAskWorld()
    const answer = await before.provider.raise(
      stamped(
        raiseInput({
          occurrenceKey: 'practice:1',
          recipients: [{ kind: 'target', targetId: 'phone-ann' }],
          title: 'Time to practise',
          body: 'das Haus',
          choices: CHOICES,
        }),
        ASK_ADDON,
      ),
    )
    const queued = answer.results[0]
    const deliveryId = queued?.status === 'queued' ? queued.deliveryId : ''
    // A second centre over the same records: the row is read back from what was stored.
    const after = makeAskWorld(before.records, before.clock)
    const entry = await after.outbox.readEntry(deliveryId)
    expect(entry === null ? undefined : raiseOf(entry)?.choices).toEqual(CHOICES)
    await after.outbox.load()
    await after.outbox.drainOnce()
    await after.outbox.idle()
    expect(after.sends[0]?.notification.actions).toEqual(BUTTONS)
  })

  it('a delivery that offers choices is kept for its day: 2000 later deliveries do not push it out', async () => {
    const world = makeAskWorld()
    await world.raiseAndSend({ ...toAnn, choices: CHOICES })
    await world.raiseAndSend({ ...toAnn, occurrenceKey: 'practice:plain' })
    const [offering, plain] = world.sends.map((send) => send.notification.deliveryRef ?? '')
    for (let n = 0; n <= DELIVERY_INDEX_MAX; n += 1) {
      world.index.register({ deliveryId: `cam-${n}`, ownerUserId: 'bob', media: [] })
    }
    expect(world.index.lookup(offering ?? '', 'ann').ok).toBe(true)
    // One that neither asks nor offers a choice still leaves by the cap.
    expect(world.index.lookup(plain ?? '', 'ann')).toMatchObject({ ok: false, lost: true })
  })

  it('a push that offers choices does not leave before its delivery is stored', async () => {
    const world = makeAskWorld()
    const order: string[] = []
    const settled = world.index.settled.bind(world.index)
    world.index.settled = async () => {
      await settled()
      order.push('stored')
    }
    await world.raiseAndSend({ ...toAnn, occurrenceKey: 'practice:plain' })
    expect(order).toEqual([])
    await world.raiseAndSend({ ...toAnn, choices: CHOICES })
    expect(order).toEqual(['stored'])
    expect(ncTable(world.records, 'delivery-index').size).toBe(2)
  })

  it('a group that offers choices waits for nothing: no button is sent to it; one that asks still waits', async () => {
    const world = makeAskWorld()
    world.targets = [
      appTarget('phone-ann', 'ann'),
      { ...appTarget('family', 'ann'), kind: 'group', memberIds: ['phone-ann'] },
    ]
    const order: string[] = []
    const settled = world.index.settled.bind(world.index)
    world.index.settled = async () => {
      await settled()
      order.push('stored')
    }
    const toFamily = { recipients: [{ kind: 'target', targetId: 'family' }] }
    await world.raiseAndSend({ ...toFamily, content: undefined, choices: CHOICES })
    expect(world.sends).toHaveLength(1)
    expect(order).toEqual([])
    await world.raiseAndSend({ ...toFamily, occurrenceKey: 'practice:asks' })
    expect(world.sends).toHaveLength(2)
    expect(order).toEqual(['stored'])
  })
})
