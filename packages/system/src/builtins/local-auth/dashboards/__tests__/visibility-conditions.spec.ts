/** The visibility conditions of widgets on the hub (planning#765): who may name a device, and who learns what. */
import type { AutomationWhen, DashboardCondition } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { ConditionReads } from '../judge-conditions.js'
import {
  ALICE,
  BOB,
  doc,
  make,
  ROOT,
  tile,
  type World,
  world,
  type WorldOptions,
} from './support.js'

const LAMP = 8
const GATE = 41

const gateIs = (value: string, deviceId = GATE): AutomationWhen => ({
  kind: 'device-is',
  deviceId,
  cap: 'lock-control',
  fieldPath: 'state',
  operator: 'eq',
  value,
})

const lampWhen = (when: AutomationWhen) => ({ ...tile('widget01', LAMP), visible: { when } })

/** The gate is open; every other device answers nothing. */
function gateOpen(over: Partial<ConditionReads> = {}) {
  const slice = vi.fn<ConditionReads['slice']>(async (deviceId) =>
    deviceId === GATE ? { state: 'unlocked' } : null,
  )
  return {
    slice,
    site: vi.fn<ConditionReads['site']>(async () => ({ timeZone: 'Europe/Rome', lat: 0, lon: 0 })),
    ...over,
  }
}

const RIGHTS: WorldOptions['rights'] = {
  alice: { sees: [LAMP, GATE], command: [LAMP, GATE] },
  bob: { sees: [LAMP], command: [LAMP], unknown: [50] },
}

async function verdicts(
  w: World,
  caller: typeof ALICE,
  ...whens: readonly unknown[]
): Promise<readonly string[]> {
  const conditions = whens.map((when, i): DashboardCondition => ({ widgetId: `w${i}`, when }))
  const answers = await w.service.judgeConditions({ caller, conditions })
  expect(answers.map(({ widgetId }) => widgetId)).toEqual(conditions.map((c) => c.widgetId))
  return answers.map(({ verdict }) => verdict)
}

describe('judging a visibility condition', () => {
  it('shows what holds and hides what does not', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: gateOpen() })
    expect(await verdicts(w, ALICE, gateIs('unlocked'), gateIs('locked'))).toEqual([
      'shown',
      'hidden',
    ])
  })

  it('says nothing about a device the person does not see, and does not read it', async () => {
    const reads = gateOpen()
    const w = await world({ rights: RIGHTS, conditionReads: reads })
    const either: AutomationWhen = {
      kind: 'any',
      children: [gateIs('unlocked'), gateIs('on', LAMP)],
    }
    expect(
      await verdicts(w, BOB, gateIs('unlocked'), gateIs('locked'), either, gateIs('locked', 50)),
    ).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
    expect(reads.slice).not.toHaveBeenCalled()
  })

  it('never hides on a state that is not known, however it is turned', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: gateOpen() })
    const lamp = gateIs('on', LAMP)
    expect(await verdicts(w, ALICE, lamp, { kind: 'not', child: lamp })).toEqual([
      'unknown',
      'unknown',
    ])
  })

  it('a read that fails, or a site that cannot be read, costs only its own conditions', async () => {
    const reads = gateOpen({
      slice: async (deviceId) => {
        if (deviceId === LAMP) throw new Error('no answer')
        return { state: 'unlocked' }
      },
      site: async () => {
        throw new Error('no site')
      },
    })
    const w = await world({ rights: RIGHTS, conditionReads: reads })
    const monday: AutomationWhen = { kind: 'time-is', days: ['mon'] }
    expect(await verdicts(w, ALICE, gateIs('on', LAMP), monday, gateIs('locked'))).toEqual([
      'unknown',
      'unknown',
      'hidden',
    ])
  })

  it('reads the clock of the house', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: gateOpen() })
    // The clock of this world is one second after the epoch: a Thursday.
    expect(
      await verdicts(
        w,
        ALICE,
        { kind: 'time-is', days: ['thu'] },
        { kind: 'time-is', days: ['fri'] },
      ),
    ).toEqual(['shown', 'hidden'])
  })

  it('answers unknown for what is no condition of a widget, and judges the others', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: gateOpen() })
    expect(await verdicts(w, ALICE, null, { kind: 'manual' }, gateIs('locked'))).toEqual([
      'unknown',
      'unknown',
      'hidden',
    ])
  })

  it('reads a slice once for all the conditions, and the site only when one asks for the time', async () => {
    const reads = gateOpen()
    const w = await world({ rights: RIGHTS, conditionReads: reads })
    await verdicts(w, ALICE, gateIs('locked'), gateIs('unlocked'), gateIs('jammed'))
    expect(reads.slice).toHaveBeenCalledTimes(1)
    expect(reads.site).not.toHaveBeenCalled()
  })

  it('shows everything while the hub cannot judge, and to somebody who has no row', async () => {
    const early = await world({ rights: RIGHTS, conditionReads: gateOpen(), reachOf: () => null })
    expect(await verdicts(early, ALICE, gateIs('locked'))).toEqual(['unknown'])
    const noState = await world({ rights: RIGHTS })
    expect(await verdicts(noState, ALICE, gateIs('locked'))).toEqual(['unknown'])
    const gone = await world({ rights: RIGHTS, conditionReads: gateOpen(), gone: ['alice'] })
    expect(await verdicts(gone, ALICE, gateIs('locked'))).toEqual(['unknown'])
  })
})

describe('saving a visibility condition', () => {
  const REFUSED = { status: 'refused', code: 'device-not-visible', deviceIds: [GATE] }

  it('takes only devices the person who saves can see', async () => {
    const w = await world({ rights: RIGHTS })
    const content = doc('Mine', [lampWhen(gateIs('locked'))])
    expect(await w.service.create({ caller: BOB, content })).toEqual(REFUSED)
    expect(await w.service.create({ caller: ALICE, content })).toMatchObject({ status: 'saved' })
    expect(await w.service.create({ caller: ROOT, content })).toMatchObject({ status: 'saved' })
  })

  it('refuses an editor a new one, and leaves the one that is stored alone', async () => {
    const w = await world({ rights: RIGHTS })
    const plain = await make(w, ALICE, doc('Mine', [tile('widget01', LAMP)]))
    const ruled = await make(w, ALICE, doc('Mine', [lampWhen(gateIs('locked'))]))
    for (const id of [plain, ruled]) await w.share(id, 'bob', 'edit')
    const next = doc('Mine', [lampWhen(gateIs('unlocked'))])
    const save = (id: string) =>
      w.service.update({ caller: BOB, id, baseRevision: 1, content: next })
    expect(await save(plain)).toEqual(REFUSED)
    expect(await save(ruled)).toMatchObject({ status: 'saved' })
  })

  it('does not take a device of a widget for one the editor sees', async () => {
    const w = await world({ rights: RIGHTS })
    const id = await make(w, ALICE, doc('Mine', [tile('widget01', GATE)]))
    await w.share(id, 'bob', 'edit')
    const content = doc('Mine', [
      { ...tile('widget01', GATE), visible: { when: gateIs('locked') } },
    ])
    expect(await w.service.update({ caller: BOB, id, baseRevision: 1, content })).toEqual(REFUSED)
  })

  it('offers the people it is shared with nothing on the device it reads', async () => {
    const w = await world({ rights: RIGHTS })
    const id = await make(w, ALICE, doc('Mine', [lampWhen(gateIs('locked'))]))
    await w.share(id, 'bob', 'view')
    expect(w.service.index.offersOf('bob', LAMP)).toHaveLength(1)
    expect(w.service.index.offersOf('bob', GATE)).toEqual([])
  })

  it('survives the removal of the device it reads', async () => {
    const w = await world({ rights: RIGHTS })
    const content = doc('Mine', [lampWhen(gateIs('locked'))])
    const id = await make(w, ALICE, content)
    await w.service.removeDevice(GATE)
    expect(await w.service.get({ caller: ALICE, id })).toMatchObject({
      status: 'ok',
      dashboard: { revision: 1, content },
    })
  })
})
