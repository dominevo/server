/**
 * What the scheduled summary lists as available is checked against what each node really has
 * before the summary is written (planning#1678): a package that is current is not listed, and a
 * node that does not answer keeps its rows (D49).
 */
import { scheduleForSendTimes } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MINUTE, RolloutWorld, SERVER, UPDATE_KINDS } from './support/update-rollout-world.js'

const DAY = '2026-12-24T10:00:00Z'
const CAMERAS = '@example/addon-cameras'
const PIPELINE = '@example/addon-pipeline'
const CLOSED = 'state summary: updates the nodes already have are closed'

const worlds: RolloutWorld[] = []

/** Sends nothing but its summary, at 11:00 UTC: an hour after the start. */
async function start(): Promise<RolloutWorld> {
  const world = await RolloutWorld.start(DAY, UPDATE_KINDS, {
    systemEventDelivery: {
      mode: 'summary',
      schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 11 * 60 }], 'UTC'),
    },
  })
  worlds.push(world)
  return world
}

afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.stop()))
  vi.useRealTimers()
})

const closedLines = (world: RolloutWorld): number =>
  world.infos.filter((line) => line === CLOSED).length

describe('the standing updates of a scheduled summary', () => {
  it('are all stale: nothing is sent, and one line says why', async () => {
    const world = await start()
    world.available('addon', CAMERAS, '1.0.1', ['hub'])
    world.available('addon', PIPELINE, '1.0.1', ['agent-a'])
    world.available('server', SERVER, '1.2.500', ['agent-b'])
    world.running.set('agent-b', '1.2.499')
    // Said to be available, and behind for real, long before the summary.
    await world.pass(20 * MINUTE)
    // Then each node gets it, and nobody says so.
    world.installAddon(CAMERAS, '1.0.1', 'hub')
    world.installAddon(PIPELINE, '1.0.2', 'agent-a')
    world.running.set('agent-b', '1.2.500')
    await world.pass(41 * MINUTE)
    expect(world.sent).toEqual([])
    expect(closedLines(world)).toBe(1)
  })

  it('left by the process before this one go at the first summary', async () => {
    const world = await start()
    world.available('addon', CAMERAS, '1.0.1', ['hub'])
    await world.pass(20 * MINUTE)
    await world.stop()
    world.installAddon(CAMERAS, '1.0.1', 'hub')
    await world.boot()
    await world.pass(41 * MINUTE)
    expect(world.sent).toEqual([])
  })

  it('lists only what is still behind', async () => {
    const world = await start()
    world.available('addon', CAMERAS, '1.0.1', ['hub'])
    world.available('addon', PIPELINE, '1.0.1', ['agent-a'])
    await world.pass(20 * MINUTE)
    world.installAddon(CAMERAS, '1.0.1', 'hub')
    await world.pass(41 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain(PIPELINE)
    expect(world.sent[0]?.body).not.toContain(CAMERAS)
  })

  it.each([
    'empty',
    'throws',
    'hangs',
  ] as const)('keeps the rows of a node that does not answer (%s)', async (silence) => {
    const world = await start()
    world.available('addon', CAMERAS, '1.0.1', ['agent-a'])
    world.available('server', SERVER, '1.2.500', ['agent-b'])
    world.running.set('agent-b', '1.2.499')
    await world.pass(20 * MINUTE)
    world.installAddon(CAMERAS, '1.0.1', 'agent-a')
    world.silentNodes.set('agent-a', silence)
    world.running.delete('agent-b')
    await world.pass(42 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain(CAMERAS)
    expect(world.sent[0]?.body).toContain('1.2.500')
    expect(closedLines(world)).toBe(0)
  })

  it('go at once when a later check finds nothing behind', async () => {
    const world = await start()
    world.available('addon', CAMERAS, '1.0.1', ['hub'])
    world.available('addon', PIPELINE, '1.0.1', ['agent-a'])
    await world.pass(20 * MINUTE)
    // Nobody answers for itself: only the check says that the hub has everything.
    world.silentNodes.set('hub', 'throws')
    world.silentNodes.set('agent-a', 'throws')
    world.checked('addon', 'hub', [])
    await world.pass(41 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).not.toContain(CAMERAS)
    expect(world.sent[0]?.body).toContain(PIPELINE)
  })
})
