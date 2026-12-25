/**
 * An addon that reaches a node with its server update is announced by nobody: no
 * `addon.updated` comes from an agent. What was held as "available" for it is checked
 * against what the node has, and an unanswered question says and drops nothing
 * (planning#1580, D1253).
 */
import { scheduleForSendTimes } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ADDONS_ASK_AGAIN_MS, ROLLOUT_QUIET_MS } from '../update-rollout.js'
import { MINUTE, rollNode, RolloutWorld, UPDATE_KINDS } from './support/update-rollout-world.js'

const DAY = '2026-12-24T10:00:00Z'
const NEW = '1.2.500'
const AGENT_UI = '@example/addon-agent-ui'
const PIPELINE = '@example/addon-pipeline'
const SETTLED = ROLLOUT_QUIET_MS + 2 * MINUTE

const worlds: RolloutWorld[] = []

async function start(rule: Readonly<Record<string, unknown>> = {}): Promise<RolloutWorld> {
  const world = await RolloutWorld.start(DAY, UPDATE_KINDS, rule)
  worlds.push(world)
  return world
}

afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.stop()))
  vi.useRealTimers()
})

/** Sends nothing but its summary, at 11:00 UTC: an hour after the start. */
const summaryOnly = {
  systemEventDelivery: {
    mode: 'summary',
    schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 11 * 60 }], 'UTC'),
  },
}

const about = (world: RolloutWorld, text: string) =>
  world.sent.filter((message) => `${message.title}\n${message.body}`.includes(text))

describe('an addon that came with the server update of its node', () => {
  it('is not said to be available: the node has it', async () => {
    const world = await start({ groupWithinSec: undefined })
    for (const nodeId of ['agent-a', 'agent-b']) {
      world.available('addon', AGENT_UI, '1.0.1', [nodeId])
      await rollNode(world, nodeId, NEW)
      world.installAddon(AGENT_UI, '1.0.1', nodeId)
    }
    await world.pass(SETTLED + MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(about(world, AGENT_UI)).toEqual([])
  })

  it('is said, with its node, for the node that did not get it', async () => {
    const world = await start({ groupWithinSec: undefined })
    for (const nodeId of ['agent-a', 'agent-b']) {
      world.available('addon', AGENT_UI, '1.0.1', [nodeId])
      world.available('addon', PIPELINE, '1.0.1', [nodeId])
      await rollNode(world, nodeId, NEW)
    }
    world.installAddon(PIPELINE, '1.0.2', 'agent-a')
    await world.pass(SETTLED + MINUTE)
    const said = about(world, PIPELINE)
    expect(said).toHaveLength(1)
    const [ofA, ofB] = (said[0]?.body ?? '').split('Agent B:')
    expect(ofB).toContain(`• ${PIPELINE} 1.0.0 → 1.0.1`)
    expect(ofA).toContain('Agent A:')
    expect(ofA).not.toContain(PIPELINE)
  })

  it('is gone from a scheduled summary too', async () => {
    const world = await start(summaryOnly)
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    world.available('addon', AGENT_UI, '1.0.1', ['agent-b'])
    world.installAddon(AGENT_UI, '1.0.1', 'agent-a')
    await world.pass(61 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain('Agent B')
    expect(world.sent[0]?.body).not.toContain('Agent A')
  })

  it('is gone from it also when it was said to be available long before the update', async () => {
    const world = await start(summaryOnly)
    for (const nodeId of ['agent-a', 'agent-b']) {
      world.available('addon', AGENT_UI, '1.0.1', [nodeId])
    }
    // Said and no longer held; the update comes later.
    await world.pass(20 * MINUTE)
    world.silentNodes.set('agent-a', 'throws')
    for (const nodeId of ['agent-a', 'agent-b']) await rollNode(world, nodeId, NEW)
    world.installAddon(AGENT_UI, '1.0.1', 'agent-a')
    // The first question gets no answer: that closes nothing, and it is asked again.
    await world.pass(SETTLED)
    world.silentNodes.clear()
    await world.pass(30 * MINUTE)
    const listed = about(world, AGENT_UI)
    expect(listed).toHaveLength(1)
    expect(listed[0]?.body).toContain('Agent B')
    expect(listed[0]?.body).not.toContain('Agent A')
  })

  it('does not close a newer update that comes while the node is asked', async () => {
    const world = await start(summaryOnly)
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    world.installAddon(AGENT_UI, '1.0.1', 'agent-a')
    world.duringAddonQuestion = () => {
      world.duringAddonQuestion = null
      world.available('addon', AGENT_UI, '1.0.2', ['agent-a'])
    }
    await world.pass(61 * MINUTE)
    expect(about(world, '1.0.2')).toHaveLength(1)
  })
})

describe('a node that does not say which addons it has', () => {
  it('keeps the news held: dropped once the node says it has the version', async () => {
    const world = await start()
    world.silentNodes.set('agent-a', 'empty')
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    await world.pass(4 * 60 * MINUTE)
    expect(world.sent).toEqual([])
    world.installAddon(AGENT_UI, '1.0.1', 'agent-a')
    world.silentNodes.clear()
    await world.pass(ADDONS_ASK_AGAIN_MS + MINUTE)
    expect(world.sent).toEqual([])
  })

  it('and said, once, when the node says it is behind: only the newest list', async () => {
    const world = await start()
    world.silentNodes.set('agent-a', 'empty')
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    await world.pass(60 * MINUTE)
    world.available('addon', AGENT_UI, '1.0.2', ['agent-a'])
    await world.pass(60 * MINUTE)
    expect(world.sent).toEqual([])
    await world.stop()
    await world.boot()
    world.silentNodes.clear()
    await world.pass(ADDONS_ASK_AGAIN_MS + 2 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain('1.0.2')
    expect(world.sent[0]?.title).toContain('Agent A')
  })

  it.each([
    'empty',
    'throws',
    'hangs',
  ] as const)('is logged once, asked every 5 min (%s)', async (silence) => {
    const world = await start()
    world.silentNodes.set('agent-a', silence)
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    await world.pass(66 * MINUTE)
    expect(world.sent).toEqual([])
    expect(world.addonQuestions.length).toBeGreaterThan(8)
    expect(world.addonQuestions.length).toBeLessThan(15)
    const said = (): number =>
      world.infos.filter((line) => line.includes('did not say which addons')).length
    expect(said()).toBe(1)
    world.silentNodes.clear()
    await world.pass(ADDONS_ASK_AGAIN_MS + MINUTE)
    expect(world.sent).toHaveLength(1)
  })

  it('is no longer waited for once it is removed, and that is logged', async () => {
    const world = await start()
    world.silentNodes.set('agent-a', 'throws')
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    await world.pass(30 * MINUTE)
    world.infos.length = 0
    world.removeNode('agent-a')
    expect(world.infos).toContain('update available not announced')
    world.silentNodes.clear()
    const asked = world.addonQuestions.length
    await world.pass(30 * MINUTE)
    expect(world.addonQuestions).toHaveLength(asked)
    expect(world.sent).toEqual([])
  })

  it('does not use up the time the queue has to store the news', async () => {
    const world = await start()
    world.silentNodes.set('agent-a', 'throws')
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    await world.pass(25 * 60 * MINUTE)
    world.silentNodes.clear()
    world.outboxRefuses = true
    await world.pass(ADDONS_ASK_AGAIN_MS + MINUTE)
    // A stop loses what the queue itself was still trying to write.
    await world.stop()
    world.outboxRefuses = false
    await world.boot()
    await world.pass(5 * MINUTE)
    expect(about(world, AGENT_UI)).toHaveLength(1)
  })
})

describe('a node that answers without one of the addons', () => {
  it('delays only that one: said when the node had time to load it', async () => {
    const world = await start()
    world.addons.set('agent-a', new Map([[PIPELINE, '1.0.0']]))
    world.availableList('agent-a', [AGENT_UI, PIPELINE], '1.0.1')
    await world.pass(SETTLED)
    expect(about(world, PIPELINE)).toHaveLength(1)
    expect(about(world, AGENT_UI)).toEqual([])
    const asked = world.addonQuestions.length
    await world.pass(60 * MINUTE)
    expect(world.addonQuestions.length - asked).toBeLessThan(15)
    expect(world.infos.filter((line) => line.includes('does not list the addon'))).toHaveLength(1)
    expect(world.sent).toHaveLength(1)
    await world.pass(3 * 60 * MINUTE)
    expect(about(world, AGENT_UI)).toHaveLength(1)
    expect(world.sent).toHaveLength(2)
  })
})
