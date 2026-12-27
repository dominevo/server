/** The visibility conditions of widgets on the hub (planning#765): who may name a device, and who learns what. */
import {
  type AutomationWhen,
  type DashboardCondition,
  offeredKey,
  type OfferedFields,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { type ConditionReads, JUDGE_TIMEOUT_MS, MOST_READS } from '../judge-conditions.js'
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

const offering = (...fields: readonly (readonly [string, string])[]): OfferedFields =>
  new Map(fields.map(([cap, path]) => [offeredKey(cap, path), undefined]))

/** The gate is open; every other device answers nothing. */
function gateOpen(over: Partial<ConditionReads> = {}) {
  const slice = vi.fn<ConditionReads['slice']>(async (deviceId) =>
    deviceId === GATE ? { state: 'unlocked' } : null,
  )
  return {
    slice,
    offered: vi.fn<ConditionReads['offered']>(async () => offering(['lock-control', 'state'])),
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

  it('what is known decides beside a state that is not, whatever the order (D1287)', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: gateOpen() })
    const lamp = gateIs('on', LAMP)
    const answers = await verdicts(
      w,
      ALICE,
      { kind: 'all', children: [lamp, gateIs('locked')] },
      { kind: 'any', children: [lamp, gateIs('unlocked')] },
      { kind: 'any', children: [lamp, gateIs('locked')] },
    )
    expect(answers).toEqual(['hidden', 'shown', 'unknown'])
  })

  it('a number the device says it has no value for hides, one that was not read shows (D1287)', async () => {
    const brighter: AutomationWhen = {
      kind: 'device-is',
      deviceId: LAMP,
      cap: 'brightness',
      fieldPath: 'level',
      operator: 'gt',
      value: 20,
    }
    const saying = async (slice: object) => {
      const reads = gateOpen({
        slice: async () => slice,
        offered: async () => offering(['brightness', 'level']),
      })
      const w = await world({ rights: RIGHTS, conditionReads: reads })
      const lit: AutomationWhen = { ...brighter, operator: 'ne', value: 0 }
      return verdicts(w, ALICE, brighter, { kind: 'not', child: brighter }, lit)
    }
    // "is not 0" does not hide a widget because the number went empty
    expect(await saying({ level: null })).toEqual(['hidden', 'unknown', 'unknown'])
    expect(await saying({})).toEqual(['unknown', 'unknown', 'unknown'])
    expect(await saying({ level: 80 })).toEqual(['shown', 'hidden', 'shown'])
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
    const noState = await world({ rights: RIGHTS, conditionReads: null })
    expect(await verdicts(noState, ALICE, gateIs('locked'))).toEqual(['unknown'])
    const gone = await world({ rights: RIGHTS, conditionReads: gateOpen(), gone: ['alice'] })
    expect(await verdicts(gone, ALICE, gateIs('locked'))).toEqual(['unknown'])
  })
})

describe('what one call may cost', () => {
  /** As many conditions, of as many rows, as one call takes. */
  const fullCall = (leaf: (n: number) => AutomationWhen): readonly AutomationWhen[] =>
    Array.from({ length: 300 }, (_, i) => ({
      kind: 'any',
      children: Array.from({ length: 32 }, (_, k) => leaf(i * 32 + k)),
    }))
  const every = (answers: readonly string[]) => [...new Set(answers)]

  it('reads no state of a capability the device does not offer', async () => {
    const reads = gateOpen()
    const w = await world({ rights: RIGHTS, conditionReads: reads })
    const invented = fullCall((n) => ({
      kind: 'device-is',
      deviceId: GATE,
      cap: `made-up-${n}`,
      fieldPath: 'state',
      operator: 'eq',
      value: 'x',
    }))
    expect(every(await verdicts(w, ALICE, ...invented))).toEqual(['unknown'])
    expect(reads.slice).not.toHaveBeenCalled()
    expect(reads.offered).toHaveBeenCalledTimes(1)
  })

  it('reads one state once, however many rows ask for it', async () => {
    const reads = gateOpen()
    const w = await world({ rights: RIGHTS, conditionReads: reads })
    const guesses = fullCall((n) => gateIs(`guess-${n}`))
    expect(every(await verdicts(w, ALICE, ...guesses))).toEqual(['hidden'])
    expect(reads.slice).toHaveBeenCalledTimes(1)
    expect(reads.offered).toHaveBeenCalledTimes(1)
  })

  it('stops reading at a limit, and shows the widgets it did not get to', async () => {
    const reads = gateOpen({
      slice: vi.fn<ConditionReads['slice']>(async () => ({ state: 'unlocked' })),
    })
    const w = await world({ conditionReads: reads })
    const answers = await verdicts(w, ROOT, ...fullCall((n) => gateIs('locked', n + 1)))
    expect(
      vi.mocked(reads.slice).mock.calls.length + vi.mocked(reads.offered).mock.calls.length,
    ).toBe(MOST_READS)
    expect(answers.at(-1)).toBe('unknown')
  })

  it('does not wait for ever for a read that does not end', async () => {
    const w = await world({
      rights: RIGHTS,
      conditionReads: gateOpen({ slice: () => new Promise(() => undefined) }),
    })
    vi.useFakeTimers()
    try {
      const thursday: AutomationWhen = { kind: 'time-is', days: ['thu'] }
      const asked = verdicts(w, ALICE, gateIs('locked'), thursday)
      await vi.advanceTimersByTimeAsync(JUDGE_TIMEOUT_MS)
      expect(await asked).toEqual(['unknown', 'shown'])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a field the device does not offer', () => {
  const ADDRESS = 'rtsp://someone:hunter2@camera.test/live'
  const reading = (
    cap: string,
    fieldPath: string,
    value: string,
    operator: 'eq' | 'contains' = 'contains',
  ): AutomationWhen => ({ kind: 'device-is', deviceId: GATE, cap, fieldPath, operator, value })
  const states: Readonly<Record<string, unknown>> = {
    'stream-catalog': { descriptors: [{ url: ADDRESS }], main: ADDRESS },
    'lock-control': { state: 'unlocked', link: ADDRESS, secret: 'hunter2' },
    error: { active: true, code: 'E7', faults: [{ code: 'E7', message: 'hunter2' }] },
  }
  const camera = (offered: ConditionReads['offered']) =>
    gateOpen({ slice: vi.fn(async (_id: number, cap: string) => states[cap] ?? null), offered })
  const usual = async () => offering(['lock-control', 'state'], ['lock-control', 'link'])

  it('answers like one that does not exist, whatever is guessed', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: camera(usual) })
    const guesses = [
      reading('lock-control', 'nothing-here', 'x'),
      reading('stream-catalog', 'descriptors.0.url', 'hunter2'),
      reading('stream-catalog', 'descriptors.0.url', 'wrong'),
      reading('stream-catalog', 'main', 'hunter2'),
      reading('lock-control', 'secret', 'hunter2', 'eq'),
    ]
    const turned = guesses.map((child): AutomationWhen => ({ kind: 'not', child }))
    for (const caller of [ALICE, ROOT]) {
      expect(new Set(await verdicts(w, caller, ...guesses, ...turned))).toEqual(
        new Set(['unknown']),
      )
    }
  })

  it('never compares the credentials of an address', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: camera(usual) })
    const link = (value: string) => reading('lock-control', 'link', value)
    expect(await verdicts(w, ALICE, link('hunter2'), link('someone'), link('camera.test'))).toEqual(
      ['hidden', 'hidden', 'shown'],
    )
  })

  it('stays closed next to a fault condition on the same state, which still works', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: camera(usual) })
    const fault: AutomationWhen = { kind: 'device-fault-is', deviceId: GATE, codes: ['E7'] }
    const guess = reading('error', 'faults.0.message', 'hunter2')
    expect(await verdicts(w, ALICE, fault, { kind: 'all', children: [fault, guess] })).toEqual([
      'shown',
      'unknown',
    ])
  })

  it('costs only its own condition when what the device offers cannot be read', async () => {
    const reads = camera(async () => {
      throw new Error('no answer')
    })
    const w = await world({ rights: RIGHTS, conditionReads: reads })
    const thursday: AutomationWhen = { kind: 'time-is', days: ['thu'] }
    expect(await verdicts(w, ALICE, gateIs('locked'), thursday)).toEqual(['unknown', 'shown'])
  })

  it('is refused when it is saved, with the words of one that does not exist', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: camera(usual) })
    const save = (caller: typeof ALICE, cap: string, path: string) =>
      w.service.create({ caller, content: doc('Mine', [lampWhen(reading(cap, path, 'x'))]) })
    const missing = await save(ALICE, 'lock-control', 'nothing-here')
    expect(missing).toMatchObject({ status: 'refused', code: 'invalid' })
    expect(await save(ALICE, 'stream-catalog', 'descriptors.0.url')).toEqual(missing)
    expect(await save(ROOT, 'lock-control', 'secret')).toEqual(missing)
    expect(await save(ALICE, 'lock-control', 'state')).toMatchObject({ status: 'saved' })
    // Whoever does not see the device learns nothing of what it offers.
    expect(await save(BOB, 'lock-control', 'secret')).toMatchObject({ code: 'device-not-visible' })
  })

  it('is refused as the reading of a computed value', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: camera(usual) })
    const config = (path: string) => ({
      op: 'formula',
      expr: 'a',
      inputs: [{ name: 'a', deviceId: GATE, cap: 'lock-control', path }],
    })
    const save = (path: string) =>
      w.service.create({
        caller: ROOT,
        content: doc('Mine', [
          { id: 'widget01', widgetId: 'computed-value', devices: [], config: config(path) },
        ]),
      })
    expect(await save('secret')).toMatchObject({ status: 'refused', code: 'invalid' })
    expect(await save('state')).toMatchObject({ status: 'saved' })
  })

  it('in a dashboard that already has one answers nothing, also in a copy, and it can be saved', async () => {
    let offered = offering(['stream-catalog', 'main'])
    const w = await world({ rights: RIGHTS, conditionReads: camera(async () => offered) })
    const guess = reading('stream-catalog', 'main', 'camera.test')
    const content = doc('Mine', [lampWhen(guess)])
    const id = await make(w, ALICE, content)
    offered = offering()
    const copy = await w.service.duplicate({ caller: ALICE, id, title: 'Copy' })
    expect(copy).toMatchObject({ status: 'saved' })
    expect(await verdicts(w, ALICE, guess)).toEqual(['unknown'])
    const save = (next: typeof content) =>
      w.service.update({ caller: ALICE, id, baseRevision: 1, content: next })
    const other = doc('Mine', [lampWhen(reading('stream-catalog', 'other', 'x'))])
    expect(await save(other)).toMatchObject({ code: 'invalid' })
    expect(await save({ ...content, title: 'Renamed' })).toMatchObject({ status: 'saved' })
  })

  it('is not judged while the hub cannot say what the device offers', async () => {
    const w = await world({ rights: RIGHTS, conditionReads: null })
    const content = doc('Mine', [lampWhen(gateIs('locked'))])
    await expect(w.service.create({ caller: ALICE, content })).rejects.toThrow(/Try again/)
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

  it('tells an editor nothing of what a device they do not see offers, also one that is read already', async () => {
    const w = await world({ rights: RIGHTS })
    const id = await make(w, ALICE, doc('Mine', [lampWhen(gateIs('locked'))]))
    await w.share(id, 'bob', 'edit')
    const save = (cap: string, fieldPath: string) => {
      const added: AutomationWhen = {
        kind: 'device-is',
        deviceId: GATE,
        cap,
        fieldPath,
        operator: 'eq',
        value: 'x',
      }
      const when: AutomationWhen = { kind: 'all', children: [gateIs('locked'), added] }
      return w.service.update({
        caller: BOB,
        id,
        baseRevision: 1,
        content: doc('Mine', [lampWhen(when)]),
      })
    }
    expect(await save('power-meter', 'power')).toEqual(REFUSED)
    expect(await save('power-meter', 'nope')).toEqual(REFUSED)
    expect(await save('lock-control', 'nope')).toEqual(REFUSED)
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

  it('goes with the device it reads, and the widget is shown', async () => {
    const w = await world({ rights: RIGHTS })
    const id = await make(w, ALICE, doc('Mine', [lampWhen(gateIs('locked'))]))
    await w.service.removeDevice(GATE)
    const now = await w.service.get({ caller: ALICE, id })
    expect(now).toMatchObject({ dashboard: { revision: 2 } })
    expect(JSON.stringify(now)).not.toContain('"visible"')
  })

  it('is left out of the copy of somebody who does not see the device, like a reading', async () => {
    const w = await world({ rights: RIGHTS })
    const input = (name: string, deviceId: number) => ({
      name,
      deviceId,
      cap: 'power-meter',
      path: 'power',
    })
    const config = { op: 'sum', inputs: [input('a', GATE), input('b', LAMP)] }
    const id = await make(
      w,
      ROOT,
      doc('Shared', [
        lampWhen(gateIs('locked')),
        { id: 'widget02', widgetId: 'computed-value', devices: [], config },
      ]),
    )
    await w.share(id, 'bob', 'view')
    const copy = await w.service.duplicate({ caller: BOB, id, title: 'Copy' })
    expect(copy).toMatchObject({ status: 'saved' })
    expect(JSON.stringify(copy)).not.toContain(`"deviceId":${GATE}`)
    expect(JSON.stringify(copy)).toContain('"name":"a","deviceId":null')
    const own = await w.service.duplicate({ caller: ROOT, id, title: 'Copy' })
    expect(JSON.stringify(own)).toContain(`"deviceId":${GATE}`)
  })
})
