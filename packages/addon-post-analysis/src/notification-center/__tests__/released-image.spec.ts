/**
 * A newly released container image is said once per rule (planning#1678): at once, or in the first
 * summary that is really queued with it. What counts is a message that names it, never the event
 * (which can be lost) nor the window (which can pass with nothing said).
 */
import type { NcRule, NcSystemEventKind } from '@dominevo/types'
import { scheduleForSendTimes } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NcSystemStateLedger, type NcSystemStateRow } from '../state-summary/system-state-ledger.js'
import { ncTable } from './support/nc-test-deps.js'
import { MINUTE, RolloutWorld, UPDATE_KINDS } from './support/update-rollout-world.js'

const HOUR = 60 * MINUTE
const ADMIN = { userId: 'admin', isAdmin: true }
const KINDS: readonly NcSystemEventKind[] = [...UPDATE_KINDS, 'wrapper-update-available']
const at = (hour: number) =>
  scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: hour * 60 }], 'UTC')
const SUMMARY_ONLY = { mode: 'summary', schedule: at(11) }
const AT_ONCE_AND_SUMMARY = {
  mode: 'modes',
  onActivation: true,
  onDeactivation: true,
  onSchedule: { schedule: at(11), grouping: 'rule' },
}
const NEWS = '0.1.1 → 0.1.5'

const worlds: RolloutWorld[] = []
async function start(
  delivery: Readonly<Record<string, unknown>>,
  targetIds: readonly string[] = ['target-1'],
): Promise<RolloutWorld> {
  const world = await RolloutWorld.start('2026-12-24T10:00:00Z', KINDS, {
    systemEventDelivery: delivery,
    targets: targetIds.map((targetId) => ({ targetId })),
  })
  worlds.push(world)
  // The rule is armed by the first tick.
  await world.pass(MINUTE)
  return world
}
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.stop()))
  vi.useRealTimers()
})

/** Tomorrow's summary: the hours before it are skipped, a day of drain ticks is slow. */
async function nextDay(world: RolloutWorld): Promise<void> {
  const day = new Date()
  day.setUTCDate(day.getUTCDate() + 1)
  day.setUTCHours(10, 30, 0, 0)
  vi.setSystemTime(day)
  await world.pass(2 * HOUR)
}

const naming = (world: RolloutWorld, words = NEWS): number =>
  world.sent.filter(({ body }) => body.includes(words)).length

/** Who got a message naming this version, in order. */
const toldOf = (world: RolloutWorld, version: string): readonly (string | undefined)[] =>
  world.sent.flatMap(({ body }, i) => (body.includes(version) ? [world.reached[i]] : []))

function ruleOf(world: RolloutWorld): NcRule {
  const [rule] = world.current().ruleStore.list()
  if (rule === undefined) throw new Error('the world has no rule')
  return rule
}

const statuses = (world: RolloutWorld): readonly unknown[] =>
  [...ncTable(world.records, 'outbox').values()].map((row) => row['status'])

const marks = (world: RolloutWorld): readonly unknown[] =>
  [...ncTable(world.records, 'state-summary-stamps').values()].map((row) => row['saidImages'])

describe('a newly released image', () => {
  it('is in one summary of a rule that sends nothing else; the next one is news again', async () => {
    const world = await start(SUMMARY_ONLY)
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(HOUR)
    expect(naming(world)).toBe(1)

    // The checks go on finding the same image, through a restart too.
    await world.stop()
    await world.boot()
    world.image('hub', '0.1.1', '0.1.5', { news: false })
    await nextDay(world)
    expect(world.sent).toHaveLength(1)

    world.image('hub', '0.1.1', '0.1.6')
    await nextDay(world)
    expect(world.sent).toHaveLength(2)
    expect(naming(world, '0.1.1 → 0.1.6')).toBe(1)
  })

  it('told at once is not in the summary of the same rule', async () => {
    const world = await start(AT_ONCE_AND_SUMMARY)
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
    await world.pass(2 * HOUR)
    expect(world.sent).toHaveLength(1)
  })

  it('whose event was lost is in the next summary of a rule told at once', async () => {
    const world = await start(AT_ONCE_AND_SUMMARY)
    // The check that had the news was never heard: only the later ones, which have none.
    world.image('hub', '0.1.1', '0.1.5', { news: false })
    await world.pass(2 * HOUR)
    expect(naming(world)).toBe(1)
    await nextDay(world)
    expect(naming(world)).toBe(1)
  })

  it('stays owed when the window of its summary was missed', async () => {
    const world = await start(SUMMARY_ONLY)
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(MINUTE)
    await world.stop()
    vi.setSystemTime(new Date('2026-12-24T18:00:00Z'))
    await world.boot()
    await world.pass(HOUR)
    expect(world.sent).toEqual([])
    await nextDay(world)
    expect(naming(world)).toBe(1)
  })

  it('stays owed when the summary went out without the node directory', async () => {
    const world = await start(SUMMARY_ONLY)
    world.image('hub', '0.1.1', '0.1.5')
    world.directoryAnswers = false
    await world.pass(HOUR)
    expect(world.sent).toHaveLength(1)
    expect(naming(world)).toBe(0)
    world.directoryAnswers = true
    await nextDay(world)
    expect(naming(world)).toBe(1)
  })

  it('stays owed when the send time changes before it was said', async () => {
    const world = await start(SUMMARY_ONLY)
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(MINUTE)
    await world.current().ruleStore.update(ruleOf(world).id, {
      systemEventDelivery: { mode: 'summary', schedule: at(12) },
    })
    await world.pass(3 * HOUR)
    expect(naming(world)).toBe(1)
    await nextDay(world)
    expect(naming(world)).toBe(1)
  })

  it('that the outbox refused is not said', async () => {
    const world = await start(AT_ONCE_AND_SUMMARY)
    world.outboxRefuses = true
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(10 * MINUTE)
    expect(marks(world)).toEqual([{}])
    world.outboxRefuses = false
    await world.pass(HOUR)
    expect(naming(world)).toBe(1)
  })

  it('shown by a preview or a test is not said', async () => {
    const world = await start(SUMMARY_ONLY)
    world.image('hub', '0.1.1', '0.1.5')
    const center = world.current()
    const rule = ruleOf(world)
    const preview = await center.buildProvider().previewStateSummary({ rule })
    expect(preview.text).toContain(NEWS)
    await center.testStateSummary(rule)
    await world.pass(MINUTE)
    expect(naming(world)).toBe(1)
    expect(marks(world)).toEqual([{}])
    await world.pass(HOUR)
    expect(naming(world)).toBe(2)
  })

  it('that a snooze silenced, or a disabled rule never heard, is in the first summary after', async () => {
    const world = await start(AT_ONCE_AND_SUMMARY)
    const { id } = ruleOf(world)
    await world
      .current()
      .createSnooze({ scope: 'rule', ruleId: id, durationMinutes: 30, global: true }, ADMIN)
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(MINUTE)
    expect(world.sent).toEqual([])
    await world.pass(HOUR)
    expect(naming(world)).toBe(1)

    await world.current().ruleStore.setEnabled(id, false)
    world.image('hub', '0.1.1', '0.1.6')
    await world.pass(HOUR)
    await world.current().ruleStore.setEnabled(id, true)
    await nextDay(world)
    expect(naming(world, '0.1.1 → 0.1.6')).toBe(1)
  })

  it('whose message died with the push service down is said again, a restart in between', async () => {
    const world = await start(AT_ONCE_AND_SUMMARY)
    world.pushDown.add('target-1')
    world.image('hub', '0.1.1', '0.1.5')
    // Its tries run out before the summary of the hour.
    await world.pass(40 * MINUTE)
    expect(statuses(world)).toEqual(['dead'])
    await world.stop()
    await world.boot()
    world.pushDown.clear()
    await world.pass(HOUR)
    expect(naming(world)).toBe(1)
    await nextDay(world)
    expect(naming(world)).toBe(1)
  })

  it('whose summary died too is in the one after', async () => {
    const world = await start(SUMMARY_ONLY)
    world.pushDown.add('target-1')
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(2 * HOUR)
    expect(statuses(world)).toEqual(['dead'])
    world.pushDown.clear()
    await nextDay(world)
    expect(naming(world)).toBe(1)
  })

  it('still being tried is not in the summary', async () => {
    const world = await start(AT_ONCE_AND_SUMMARY)
    await world.pass(56 * MINUTE)
    world.pushDown.add('target-1')
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(6 * MINUTE)
    expect(statuses(world)).toEqual(['pending'])
    world.pushDown.clear()
    await world.pass(HOUR)
    expect(toldOf(world, '0.1.5')).toEqual(['target-1'])
  })

  it('is said again only to the recipient whose message died, or who had a snooze', async () => {
    const world = await start(AT_ONCE_AND_SUMMARY, ['target-1', 'target-2'])
    world.pushDown.add('target-2')
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(40 * MINUTE)
    world.pushDown.clear()
    await world.pass(HOUR)
    expect(toldOf(world, '0.1.5')).toEqual(['target-1', 'target-2'])

    const user = { userId: 'user-2', isAdmin: false }
    const { id } = ruleOf(world)
    await world.current().createSnooze({ scope: 'rule', ruleId: id, durationMinutes: 30 }, user)
    world.image('hub', '0.1.1', '0.1.6')
    await world.pass(MINUTE)
    await nextDay(world)
    expect(toldOf(world, '0.1.6')).toEqual(['target-1', 'target-2'])
    expect(naming(world, '0.1.1 → 0.1.6')).toBe(1)
  })

  it('stays said when the outbox has forgotten the message', async () => {
    const world = await start(SUMMARY_ONLY)
    world.image('hub', '0.1.1', '0.1.5')
    await world.pass(HOUR)
    expect(naming(world)).toBe(1)
    await world.stop()
    vi.setSystemTime(new Date('2027-01-10T10:00:00Z'))
    await world.boot()
    await world.pass(MINUTE)
    expect(statuses(world)).toEqual([])
    await nextDay(world)
    expect(naming(world)).toBe(1)
  })

  it('is remembered once per node, and forgotten with the rule', async () => {
    const world = await start({ mode: 'instant' })
    world.image('hub', '0.1.1', '0.1.5')
    world.image('agent-a', '0.1.1', '0.1.5')
    await world.pass(MINUTE)
    world.image('hub', '0.1.1', '0.1.6')
    await world.pass(MINUTE)
    const row = { 'target-1': expect.any(String) }
    expect(marks(world)).toEqual([
      { hub: { version: '0.1.6', rows: row }, 'agent-a': { version: '0.1.5', rows: row } },
    ])
    await world
      .current()
      .buildProvider()
      .deleteRule({ ruleId: ruleOf(world).id })
    expect(marks(world)).toEqual([])
  })

  it('is no news from a server that still compares its baked server with npm', async () => {
    const world = await start({ mode: 'instant' })
    world.image('hub', '0.1.107', '0.1.134', { released: false })
    await world.pass(61 * MINUTE)
    expect(world.sent).toEqual([])
  })

  it('does not name a version the image never said', async () => {
    const world = await start({ mode: 'instant' })
    world.image('hub', '', '0.1.5')
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain('0.1.5')
    expect(world.sent[0]?.body).toContain('docker compose pull')
    expect(world.sent[0]?.body).not.toMatch(/\(|\{\{/)
  })
})

describe('the standing row of an image', () => {
  function ledger(...held: readonly NcSystemStateRow[]) {
    const rows = new Map(held.map((row) => [row.key, row]))
    const port = {
      get: (key: string) => rows.get(key),
      put: (row: NcSystemStateRow) => void rows.set(row.key, row),
      remove: (key: string) => void rows.delete(key),
      all: () => [...rows.values()],
      answered: () => true,
      deferWhileOpen: () => undefined,
    }
    return { rows, ledger: new NcSystemStateLedger({ rows: port }) }
  }
  const list = (latestVersion: string) => ({
    target: 'wrapper' as const,
    nodeIds: ['hub'],
    releasedImage: true as const,
    rows: [
      { packageName: 'dominevo-wrapper', currentVersion: '0.1.1', latestVersion, nodeId: 'hub' },
    ],
  })

  it('left by the comparison with npm is closed at the start', () => {
    const { rows } = ledger({
      key: 'update:wrapper:hub:dominevo-wrapper',
      kind: 'wrapper-update-available',
      since: 1,
      nodeId: 'hub',
      packageName: 'dominevo-wrapper',
      params: { currentVersion: '0.1.107', latestVersion: '0.1.134' },
    })
    expect([...rows.keys()]).toEqual([])
  })

  it('stays through a server update, and is as old as the image it names', () => {
    const { rows, ledger: held } = ledger()
    held.observeUpdateList(list('0.1.5'), 100)
    held.observeUpdateList(list('0.1.5'), 200)
    held.observe(
      { kind: 'server-updated', subject: 's', nodeId: 'hub', textParams: {}, data: {} },
      300,
    )
    expect([...rows.values()]).toMatchObject([{ since: 100 }])
    held.observeUpdateList(list('0.1.6'), 400)
    expect([...rows.values()]).toMatchObject([{ since: 400 }])
    held.observeUpdateList({ target: 'wrapper', nodeIds: ['hub'], rows: [] }, 500)
    expect([...rows.values()]).toEqual([])
  })
})
