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
    expect(said[0]?.body).toContain(`• Agent B — ${PIPELINE} 1.0.0 → 1.0.1`)
    expect(said[0]?.body).not.toContain(`Agent A — ${PIPELINE}`)
  })

  it('is gone from a scheduled summary too', async () => {
    const world = await start({
      systemEventDelivery: {
        mode: 'summary',
        // 11:00 UTC: an hour after the start.
        schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 11 * 60 }], 'UTC'),
      },
    })
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    world.available('addon', AGENT_UI, '1.0.1', ['agent-b'])
    world.installAddon(AGENT_UI, '1.0.1', 'agent-a')
    await world.pass(61 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain('Agent B')
    expect(world.sent[0]?.body).not.toContain('Agent A')
  })
})

describe('a node that does not say which addons it has', () => {
  it('keeps the news held: dropped once the node says it has the version', async () => {
    const world = await start()
    world.silentNodes.add('agent-a')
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
    world.silentNodes.add('agent-a')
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

  it('an answer without the addon is not "it has it": said once the node had time to load it', async () => {
    const world = await start()
    world.available('addon', AGENT_UI, '1.0.1', ['agent-a'])
    world.addons.set('agent-a', new Map([[PIPELINE, '1.0.0']]))
    await world.pass(60 * MINUTE)
    expect(world.sent).toEqual([])
    await world.pass(3 * 60 * MINUTE)
    expect(about(world, AGENT_UI)).toHaveLength(1)
  })
})
