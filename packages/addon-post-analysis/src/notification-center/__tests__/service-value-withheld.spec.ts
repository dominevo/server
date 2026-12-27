/**
 * Whether a personal rule with a `serviceValue` gate fired is its owner's to know (planning#1662,
 * D1301): what everybody else reads of the deliveries, the windows and the log leaves it out.
 */
import type { NcRule, NcRulePatch } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestObjectEvent } from '../../__tests__/support/events.js'
import { makeLogRecorder } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NotificationCenter } from '../index.js'
import { NcOutbox } from '../outbox.js'
import { NcTestEventInputSchema } from '../test-event.js'
import { makeNcRecords, withNcFaults } from './support/nc-test-deps.js'
import {
  ANNA,
  COVE,
  openTidesCenter,
  ROOT,
  ruleInput,
  tides,
  type World,
} from './support/tides-world.js'

/** `undefined`: the system's own call, which names nobody. */
type Reader = typeof ROOT | undefined

let opened: Awaited<ReturnType<typeof openTidesCenter>>
let world: World
let log: ReturnType<typeof makeLogRecorder>
let stored: ReturnType<typeof makeNcRecords>

beforeEach(async () => {
  world = tides()
  log = makeLogRecorder()
  stored = makeNcRecords()
  opened = await openTidesCenter(world, { logger: log.logger, stored })
})
afterEach(async () => {
  await opened.made.stop()
})

const annasRule = async (over: Parameters<typeof ruleInput>[1] = {}): Promise<NcRule> =>
  (
    await opened.viewer['nc.createRule'](
      { rule: ruleInput(COVE, { name: 'Annas', ...over }) },
      ANNA,
    )
  ).rule
const houseRule = async (over: Parameters<typeof ruleInput>[1] = {}): Promise<NcRule> =>
  (
    await opened.provider.createRule({
      caller: ROOT,
      rule: ruleInput(undefined, { name: 'House', ...over }),
    })
  ).rule

async function fire(trackId: string, made: NotificationCenter = opened.made): Promise<void> {
  world.now += 1_000
  made.onObjectEventPersisted(
    makeTestObjectEvent({ deviceId: 101, className: 'person', timestamp: world.now, trackId }),
  )
  await made.runDrainTickForTest()
}

/** The router leaves `caller` out for the system's own call; the provider type states a person. */
function as<T extends object>(caller: Reader, input: T): T & { readonly caller: typeof ROOT } {
  const asked = { ...input, caller: caller ?? ROOT }
  if (caller === undefined) Reflect.deleteProperty(asked, 'caller')
  return asked
}

const historyOf = async (
  caller: Reader,
  filter: Parameters<typeof opened.provider.getHistory>[0]['filter'] = { limit: 50 },
): Promise<readonly string[]> =>
  (await opened.provider.getHistory(as(caller, { filter }))).entries.map(({ ruleId }) => ruleId)

describe('the history of everybody', () => {
  it('leaves her rule out for whoever is not her, and for a reader nobody named', async () => {
    const [annas, house] = [await annasRule(), await houseRule()]
    await fire('a')
    for (const filter of [{ limit: 50 }, { limit: 50, deviceId: 101, trackIds: ['a'] }]) {
      expect(await historyOf(ROOT, filter)).toEqual([house.id])
      expect(await historyOf(undefined, filter)).toEqual([house.id])
      expect((await historyOf(ANNA, filter)).toSorted()).toEqual([annas.id, house.id].toSorted())
    }
    expect(await historyOf(ROOT, { limit: 50, ruleId: annas.id })).toEqual([])
  })

  it('a page is as full as the readable rows allow', async () => {
    const often = { throttle: { cooldownSec: 0, scope: 'rule' as const } }
    const house = await houseRule(often)
    await fire('a')
    await annasRule(often)
    await fire('b')
    expect(await historyOf(ROOT, { limit: 2 })).toEqual([house.id, house.id])
  })

  it('stays so when the rule loses its condition, and when it is deleted', async () => {
    const annas = await annasRule()
    await fire('a')
    await opened.provider.updateRule({
      caller: ROOT,
      ruleId: annas.id,
      patch: { conditions: { classes: ['person'], serviceValue: null } },
    })
    expect(await historyOf(ROOT)).toEqual([])
    expect(await historyOf(ANNA)).toEqual([annas.id])
    await opened.viewer['nc.deleteRule']({ ruleId: annas.id }, ANNA)
    expect(await historyOf(ROOT)).toEqual([])
  })

  it('leaves out a row whose place one of hers took', async () => {
    const { rule: plain } = await opened.viewer['nc.createRule']({ rule: ruleInput() }, ANNA)
    const annas = await annasRule({ replaces: { ruleIds: [plain.id], waitSec: 5 } })
    await fire('a')
    // hers is sent, then the one that waited for it is judged
    for (const waitMs of [2_000, 30_000]) {
      world.now += waitMs
      await opened.made.runDrainTickForTest()
    }
    const read = await opened.provider.getHistory(as(ANNA, { filter: { limit: 50 } }))
    expect(read.entries.map(({ ruleId }) => ruleId).toSorted()).toEqual(
      [annas.id, plain.id].toSorted(),
    )
    expect(JSON.stringify(read.entries)).toContain('replacedBy')
    await opened.viewer['nc.deleteRule']({ ruleId: annas.id }, ANNA)
    expect(await historyOf(ROOT)).toEqual([])
  })

  it('covers a row sent before the rule had its condition', async () => {
    const { rule } = await opened.viewer['nc.createRule']({ rule: ruleInput() }, ANNA)
    await fire('a')
    expect(await historyOf(ROOT)).toEqual([rule.id])
    await opened.viewer['nc.updateRule'](
      { ruleId: rule.id, patch: { conditions: { classes: ['person'], serviceValue: COVE } } },
      ANNA,
    )
    expect(await historyOf(ROOT)).toEqual([])
  })

  it('of the app: every user’s without hers, her own phones with it', async () => {
    const annas = await annasRule()
    await fire('a')
    const read = async (caller: typeof ROOT, allUsers: boolean): Promise<readonly string[]> =>
      (await opened.viewer['nc.listHistory']({ limit: 50, allUsers }, caller)).entries.map(
        ({ ruleId }) => ruleId,
      )
    expect(await read(ROOT, true)).toEqual([])
    // t1 is a phone of whoever asks here: the notification reached it
    expect(await read(ROOT, false)).toEqual([annas.id])
    expect(await read(ANNA, false)).toEqual([annas.id])
  })
})

describe('how far the history of the app reached', () => {
  interface Row {
    readonly at: number
    readonly payload?: { readonly gateOwner?: string; readonly audience?: readonly string[] }
    readonly targetId?: string
  }
  const page = async (
    rows: readonly Row[],
    input: { readonly allUsers: boolean; readonly ruleId?: string },
  ) => {
    const records = makeNcRecords()
    rows.forEach(({ at, payload = {}, targetId = 'elsewhere' }, index) => {
      const createdAt = world.now - 1_000_000 + at
      const recordId = `ev-${index}`
      records.seed('outbox', {
        id: `row-${at}-${index}`,
        deviceId: 101,
        data: {
          ruleId: 'r-gone',
          targetId,
          deviceId: 101,
          recordKind: 'object-event',
          recordId,
          status: 'sent',
          createdAt,
          updatedAt: createdAt,
          payload: {
            ruleName: 'Gone',
            subject: { className: 'person', zones: [], timestamp: createdAt },
            ...payload,
          },
        },
      })
    })
    const other = await openTidesCenter(tides(), { stored: records })
    try {
      return await other.viewer['nc.listHistory']({ limit: 5, ...input }, ROOT)
    } finally {
      await other.made.stop()
    }
  }
  const PAST_THE_BOUND = 10_100

  it.each([
    ['hers', { gateOwner: 'anna' }],
    ['told to Anna alone by an addon', { audience: ['anna'] }],
  ])('is told by the rows its reader may read: %s', async (_whose, payload) => {
    const readable: Row = { at: 1, targetId: 't1' }
    const one = Array.from({ length: 600 }, () => ({ at: 20, payload }))
    const many = Array.from({ length: PAST_THE_BOUND }, (_, index) => ({ at: 20 + index, payload }))
    for (const allUsers of [true, false]) {
      const without = await page([readable], { allUsers })
      expect(without.entries).toHaveLength(1)
      for (const withheld of [one, many]) {
        const read = await page([readable, ...withheld], { allUsers })
        expect(read.entries.map(({ createdAt }) => createdAt)).toEqual(
          without.entries.map(({ createdAt }) => createdAt),
        )
        expect([read.truncated, read.resumeUntil]).toEqual([without.truncated, without.resumeUntil])
      }
    }
  })

  it('a filter that names only rules its reader is not told of walks nothing', async () => {
    const [annas, house] = [await annasRule(), await houseRule()]
    await fire('a')
    const walked = vi.spyOn(NcOutbox.prototype, 'queryHistory')
    const seen = async (caller: typeof ROOT, ruleId: string | string[]): Promise<number> =>
      (await opened.viewer['nc.listHistory']({ limit: 50, allUsers: true, ruleId }, caller)).entries
        .length
    try {
      expect(await seen(ROOT, annas.id)).toBe(0)
      expect(await historyOf(ROOT, { limit: 50, ruleId: annas.id })).toEqual([])
      expect(walked).not.toHaveBeenCalled()
      expect(await seen(ROOT, [annas.id, house.id])).toBe(1)
      expect(walked.mock.calls[0]?.[0].ruleId).toEqual([house.id])
      expect(await historyOf(ANNA, { limit: 50, ruleId: annas.id })).toEqual([annas.id])
      // her notification that reached a phone of the reader is still told
      const own = { limit: 50, allUsers: false, ruleId: annas.id }
      expect((await opened.viewer['nc.listHistory'](own, ROOT)).entries).toHaveLength(1)
    } finally {
      walked.mockRestore()
    }
  })
})

describe('the last runs', () => {
  it('say which rules they do not speak of', async () => {
    const [annas, house] = [await annasRule(), await houseRule()]
    await fire('a')
    const runs = async (caller: Reader) => {
      const read = await opened.provider.getRuleLastRuns(as(caller, {}))
      return { ran: read.runs.map(({ ruleId }) => ruleId).toSorted(), withheld: read.withheld }
    }
    expect(await runs(ROOT)).toEqual({ ran: [house.id], withheld: [annas.id] })
    expect(await runs(undefined)).toEqual({ ran: [house.id], withheld: [annas.id] })
    expect(await runs(ANNA)).toEqual({ ran: [annas.id, house.id].toSorted(), withheld: undefined })
  })

  it('do not speak of a run from before the condition was removed', async () => {
    const annas = await annasRule()
    await fire('a')
    const patch: NcRulePatch = { conditions: { classes: ['person'], serviceValue: null } }
    await opened.provider.updateRule({ caller: ROOT, ruleId: annas.id, patch })
    expect((await opened.provider.getRuleLastRuns(as(ROOT, {}))).runs).toEqual([])
    expect((await opened.provider.getRuleLastRuns(as(ANNA, {}))).runs).toHaveLength(1)
  })

  it('answer the same whether hers ran or not', async () => {
    await annasRule()
    const before = await opened.provider.getRuleLastRuns(as(ROOT, {}))
    await fire('a')
    expect(await opened.provider.getRuleLastRuns(as(ROOT, {}))).toEqual(before)
  })
})

describe('the grouped windows', () => {
  it('open and closed, are told to the owner alone, the deleted rule included', async () => {
    const annas = await annasRule({ groupingSec: 20 })
    const groups = async (caller: typeof ROOT) =>
      (await opened.viewer['nc.listTrackGroups']({}, caller)).groups
    await fire('a')
    await expect.poll(async () => (await groups(ANNA)).length).toBe(1)
    expect(await groups(ROOT)).toEqual([])
    world.now += 60_000
    await opened.made.runDrainTickForTest()
    await expect.poll(async () => (await groups(ANNA)).map(({ sealed }) => sealed)).toEqual([true])
    expect(JSON.stringify(await groups(ANNA))).not.toContain('gateOwner')
    await opened.viewer['nc.deleteRule']({ ruleId: annas.id }, ANNA)
    expect(await groups(ROOT)).toEqual([])
  })

  it('of a rule deleted while its window is open stay hers', async () => {
    const annas = await annasRule({ groupingSec: 20 })
    const groups = async (caller: typeof ROOT) =>
      (await opened.viewer['nc.listTrackGroups']({}, caller)).groups
    await fire('a')
    await expect.poll(async () => (await groups(ANNA)).length).toBe(1)
    await opened.viewer['nc.deleteRule']({ ruleId: annas.id }, ANNA)
    world.now += 60_000
    await opened.made.runDrainTickForTest()
    await expect.poll(async () => (await groups(ANNA)).map(({ sealed }) => sealed)).toEqual([true])
    expect(await groups(ROOT)).toEqual([])
  })
})

describe('a test run by somebody else', () => {
  it('answers the same while the rule is cooling down', async () => {
    const annas = await annasRule({ throttle: { cooldownSec: 600, scope: 'rule' } })
    const input = NcTestEventInputSchema.parse({
      trigger: 'object-event',
      deviceId: 101,
      classNames: ['person'],
      still: 'none',
      onlyRuleId: annas.id,
    })
    const annaAsAdmin = { ...ANNA, isAdmin: true }
    const outcomeFor = async (caller: typeof ROOT) =>
      (await opened.viewer['nc.injectTestEvent'](input, caller)).outcomes
    const before = await outcomeFor(ROOT)
    expect(before).toMatchObject([{ matched: true, cooldown: 'bypassed' }])
    await fire('a')
    expect(await outcomeFor(ROOT)).toEqual(before)
    expect(await outcomeFor(annaAsAdmin)).toMatchObject([{ cooldown: 'suppressed' }])
  })
})

describe('the log', () => {
  /** What the log says of the camera while one event is judged and delivered. */
  async function saidOf(level: number): Promise<readonly string[]> {
    world.level = level
    await opened.made.serviceValues.changed({ service: 'tides' })
    await opened.made.runDrainTickForTest()
    log.entries.length = 0
    await fire(`at-${level}`)
    const statuses = async (): Promise<readonly string[]> => {
      const read = await opened.provider.getHistory(as(ANNA, { filter: { limit: 50 } }))
      return read.entries.map(({ status }) => status)
    }
    // the sending has a log of its own, which ends after the drain
    await expect.poll(statuses, { timeout: 10_000 }).not.toContain('pending')
    return log.entries
      .filter(({ extras }) => extras?.tags?.['deviceId'] === 101)
      .map((entry) => `${entry.level} ${entry.message}`)
  }

  it('says the same whether her rule fired or not, and does not name it', async () => {
    const annas = await annasRule()
    const fired = await saidOf(3)
    expect(JSON.stringify(log.entries)).not.toContain(annas.id)
    expect(JSON.stringify(log.entries)).not.toContain(annas.name)
    expect(await historyOf(ANNA)).toHaveLength(1)
    world.now += 3_600_000
    const refused = await saidOf(1)
    expect(await historyOf(ANNA)).toHaveLength(1)
    expect(refused).toEqual(fired)
  })

  it('tells of the rule of the house as before', async () => {
    const house = await houseRule()
    log.entries.length = 0
    await fire('a')
    expect(JSON.stringify(log.entries)).toContain(house.id)
  })
})

describe('an update is judged on the rule as it is when it is written', () => {
  it('with a condition the owner has just set, by both routes', async () => {
    for (const route of ['admin page', 'app'] as const) {
      const { rule } = await opened.viewer['nc.createRule']({ rule: ruleInput() }, ANNA)
      const store = opened.made.ruleStore
      const patch: NcRulePatch = { targets: [{ targetId: 't2' }] }
      const update = store.update.bind(store)
      // The owner's save lands between the checks of this update and its write.
      store.update = async (...args) => {
        store.update = update
        await update(rule.id, { conditions: { classes: ['person'], serviceValue: COVE } })
        return update(...args)
      }
      const asked =
        route === 'app'
          ? opened.viewer['nc.updateRule']({ ruleId: rule.id, patch }, ROOT)
          : opened.provider.updateRule({ caller: ROOT, ruleId: rule.id, patch })
      await expect(asked).rejects.toThrow(/only the owner/)
      expect(store.get(rule.id)?.targets).toEqual(rule.targets)
    }
  })

  it('waits for the owner’s save that is being written', async () => {
    let release = (): void => undefined
    let held: Promise<void> | null = null
    let isWriting = false
    await opened.made.stop()
    opened = await openTidesCenter(world, {
      stored: withNcFaults(stored, {
        aroundWrite: async (kind) => {
          if (kind !== 'rules' || held === null) return
          isWriting = true
          await held
        },
      }),
    })
    const { rule } = await opened.viewer['nc.createRule']({ rule: ruleInput() }, ANNA)
    held = new Promise<void>((resolve) => (release = resolve))
    const update = (caller: typeof ROOT, patch: NcRulePatch) =>
      opened.viewer['nc.updateRule']({ ruleId: rule.id, patch }, caller)
    const hers = update(ANNA, { conditions: { classes: ['person'], serviceValue: COVE } })
    await expect.poll(() => isWriting).toBe(true)
    const other = update(ROOT, { targets: [{ targetId: 't2' }] })
    const refused = expect(other).rejects.toThrow(/only the owner/)
    await new Promise((resolve) => setImmediate(resolve))
    release()
    await Promise.all([hers, refused])
    expect(opened.made.ruleStore.get(rule.id)).toMatchObject({
      targets: rule.targets,
      conditions: { serviceValue: COVE },
    })
  })
})
