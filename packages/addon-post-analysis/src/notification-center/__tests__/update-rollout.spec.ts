/**
 * One message per update (planning#1580), through the real centre: what the
 * phone gets while the hub and its agents are updated one after another.
 */
import type { ClusterUpdateJob } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ROLLOUT_NODE_DEADLINE_MS, ROLLOUT_QUIET_MS } from '../update-rollout.js'
import {
  MINUTE,
  rollNode,
  RolloutWorld,
  SERVER,
  UPDATE_KINDS,
} from './support/update-rollout-world.js'

const DAY = '2026-12-24T10:00:00Z'
/** 02:00 in the hub's zone, 01:00 UTC. */
const NIGHT = '2026-12-24T01:00:00Z'
const OLD = '1.2.499'
const NEW = '1.2.500'

const worlds: RolloutWorld[] = []

async function start(...args: Parameters<typeof RolloutWorld.start>): Promise<RolloutWorld> {
  const world = await RolloutWorld.start(...args)
  worlds.push(world)
  return world
}

afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.stop()))
  vi.useRealTimers()
})

const SETTLED = ROLLOUT_QUIET_MS + 2 * MINUTE

function job(state: ClusterUpdateJob['state'], steps: ClusterUpdateJob['steps']): ClusterUpdateJob {
  return {
    id: 'job-1',
    state,
    targetVersion: NEW,
    requestedBy: 'admin',
    startedAt: Date.now(),
    steps,
    skippedOffline: [],
  }
}

describe('one hub and three agents', () => {
  it('is one message, sent when it settled, naming the nodes and the version', async () => {
    const world = await start(DAY)
    for (const node of ['hub', 'agent-a', 'agent-b', 'agent-c']) await rollNode(world, node, NEW)
    expect(world.sent).toEqual([])
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
    const [message] = world.sent
    expect(message?.title).toContain('4 nodes')
    expect(message?.title).toContain(NEW)
    for (const name of ['Hub', 'Agent A', 'Agent B', 'Agent C']) {
      expect(message?.body).toContain(name)
    }
    expect(message?.priority).toBe(4)
    await world.pass(30 * MINUTE)
    expect(world.sent).toHaveLength(1)
  })

  it('the addons that land meanwhile are in the same message', async () => {
    const world = await start(DAY)
    await rollNode(world, 'hub', NEW)
    world.addonUpdated('@dominevo/addon-pipeline', '1.0.1', '1.0.2', 'hub')
    world.addonUpdated('@dominevo/addon-pipeline', '1.0.1', '1.0.2', 'agent-a')
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
    const addon = '• @dominevo/addon-pipeline 1.0.1 → 1.0.2 — installed'
    expect(world.sent[0]?.body).toBe(
      `Hub:\n• Server ${OLD} → ${NEW} — installed\n${addon}\nAgent A:\n${addon}`,
    )
  })

  it('is drawn with the same list, each package under the readable name it declares', async () => {
    const world = await start(DAY)
    world.packageNames.set('@dominevo/addon-pipeline', 'Pipeline')
    await world.pass(MINUTE)
    await rollNode(world, 'hub', NEW)
    world.addonUpdated('@dominevo/addon-pipeline', '1.0.1', '1.0.2', 'agent-a')
    await world.pass(SETTLED)
    expect(world.sent[0]?.body).toBe(
      `Hub:\n• Server ${OLD} → ${NEW} — installed\nAgent A:\n• Pipeline 1.0.1 → 1.0.2 — installed`,
    )
    const [drawing] = world.drawings()
    for (const word of ['Hub', 'Agent A', 'Pipeline', '1.0.1 → 1.0.2']) {
      expect(drawing).toContain(word)
    }
    expect(world.closed()).toEqual([
      { total: 2, body: `Server ${OLD} → ${NEW}\nAgent A Pipeline 1.0.1 → 1.0.2` },
    ])
  })

  it('a body the operator wrote stands alone: no list beside it', async () => {
    const world = await start(DAY, UPDATE_KINDS, { template: { body: 'Done: {{list}}' } })
    await rollNode(world, 'hub', NEW)
    await world.pass(SETTLED)
    expect(world.sent[0]?.body).toBe(`Done: Hub:\n• Server ${OLD} → ${NEW} — installed`)
    expect(world.drawings()).toEqual([undefined])
    expect(world.closed()).toEqual([undefined])
  })

  it('a rule that names only one of the kinds an update has still gets it', async () => {
    const world = await start(DAY, ['node-updating'])
    await rollNode(world, 'hub', NEW)
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
  })
})

describe('a restart in the middle', () => {
  it('the hub restarts during its own rollout: still one message with every node', async () => {
    const world = await start(DAY)
    await rollNode(world, 'agent-a', NEW)
    world.updating('hub', OLD, NEW)
    await world.stop()
    await world.pass(MINUTE)
    await world.boot()
    world.running.set('hub', NEW)
    world.landed('hub', OLD, NEW)
    await rollNode(world, 'agent-b', NEW)
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
    for (const name of ['Hub', 'Agent A', 'Agent B']) expect(world.sent[0]?.body).toContain(name)
  })

  it('the landing event is lost: the running version confirms the node', async () => {
    const world = await start(DAY)
    world.updating('hub', OLD, NEW)
    await world.stop()
    await world.pass(MINUTE)
    world.running.set('hub', NEW)
    await world.boot()
    await world.pass(SETTLED + MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toContain('updated')
  })

  it('a version that cannot be read decides nothing before the deadline', async () => {
    const world = await start(DAY)
    world.updating('hub', OLD, NEW)
    await world.pass(ROLLOUT_NODE_DEADLINE_MS - MINUTE)
    expect(world.sent).toEqual([])
  })
})

describe('a node that does not make it', () => {
  it('coming back on the old version is announced at once, by name', async () => {
    const world = await start(DAY)
    await rollNode(world, 'hub', NEW)
    world.updating('agent-a', OLD, NEW)
    await world.pass(MINUTE)
    world.landed('agent-a', OLD, NEW, OLD)
    await world.pass(5_000)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toContain('Agent A')
    expect(world.sent[0]?.body).toContain(OLD)
    await rollNode(world, 'agent-b', NEW)
    await world.pass(SETTLED)
    // The rest of the rollout is one message, and it names the one left behind.
    expect(world.sent).toHaveLength(2)
    expect(world.sent[1]?.body).toContain(
      `Agent A:\n• Server ${OLD} → ${NEW} — failed: came back on ${OLD}`,
    )
    expect(world.sent[1]?.title).toContain('2 nodes')
  })

  it('nothing confirms it: announced at the deadline, once', async () => {
    const world = await start(DAY)
    world.updating('agent-a', OLD, NEW)
    await world.pass(ROLLOUT_NODE_DEADLINE_MS + MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toContain('Agent A')
    await world.pass(60 * MINUTE)
    expect(world.sent).toHaveLength(1)
  })

  it('it never comes back: the missed return and the rollout are one message', async () => {
    const world = await start(DAY)
    world.agent('agent-a', true)
    world.updating('agent-a', OLD, NEW)
    world.agent('agent-a', false)
    await world.pass(60 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toContain('Agent A')
  })

  it('a job that stops says where and why, also when a restart hid the step', async () => {
    const world = await start(DAY)
    world.job = job('running', [
      { kind: 'hub-server', nodeId: 'hub', status: 'ok', detail: 'done', fromVersion: OLD },
      { kind: 'agent-server', nodeId: 'agent-a', status: 'running', detail: '' },
    ])
    await world.pass(MINUTE)
    await world.stop()
    world.job = job('failed', [
      { kind: 'hub-server', nodeId: 'hub', status: 'ok', detail: 'done', fromVersion: OLD },
      { kind: 'agent-server', nodeId: 'agent-a', status: 'failed', detail: 'the install stalled' },
    ])
    await world.boot()
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toContain('Agent A')
    expect(world.sent[0]?.body).toContain('the install stalled')
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(2)
    expect(world.sent[1]?.body).toContain('Hub')
  })

  it('an unreadable job keeps its rollout open', async () => {
    const world = await start(DAY)
    world.job = job('running', [
      { kind: 'hub-server', nodeId: 'hub', status: 'ok', detail: 'done', fromVersion: OLD },
    ])
    await world.pass(MINUTE)
    world.jobReadable = false
    await world.pass(20 * MINUTE)
    expect(world.sent).toEqual([])
    world.jobReadable = true
    world.job = job('succeeded', world.job?.steps ?? [])
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
  })
})

describe('two rollouts close together', () => {
  it('two versions are two messages', async () => {
    const world = await start(DAY)
    await rollNode(world, 'hub', NEW)
    await rollNode(world, 'agent-a', NEW)
    await rollNode(world, 'hub', '1.2.501', NEW)
    await rollNode(world, 'agent-a', '1.2.501', NEW)
    await world.pass(SETTLED)
    expect(world.sent.map((message) => message.title)).toEqual([
      expect.stringContaining(NEW),
      expect.stringContaining('1.2.501'),
    ])
  })

  it('a node that moves on before confirming the first is not a failure of it', async () => {
    const world = await start(DAY)
    await rollNode(world, 'hub', NEW)
    world.updating('agent-a', OLD, NEW)
    await world.pass(MINUTE)
    await rollNode(world, 'agent-a', '1.2.501')
    await world.pass(ROLLOUT_NODE_DEADLINE_MS + SETTLED)
    expect(world.sent).toHaveLength(2)
    expect(world.sent.some((message) => /failed/i.test(message.title))).toBe(false)
  })
})

describe('"update available"', () => {
  it('is not said for what the rollout installs, whichever came first', async () => {
    const world = await start(DAY)
    world.available('server', SERVER, NEW, ['hub', 'agent-a'])
    await rollNode(world, 'hub', NEW)
    world.available('server', SERVER, NEW, ['agent-a'])
    world.available('addon', '@dominevo/addon-pipeline', '1.0.2', ['hub'])
    await rollNode(world, 'agent-a', NEW)
    world.addonUpdated('@dominevo/addon-pipeline', '1.0.1', '1.0.2', 'hub')
    await world.pass(SETTLED + MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toContain('2 nodes')
  })

  it('is said for the addon the rollout did not bring, after it', async () => {
    const world = await start(DAY)
    world.available('addon', '@dominevo/addon-pipeline', '1.0.3', ['hub'])
    await rollNode(world, 'hub', NEW)
    await world.pass(SETTLED + 2 * MINUTE)
    expect(world.sent).toHaveLength(2)
    expect(JSON.stringify(world.sent[1])).toContain('1.0.3')
  })

  it('is said outside a rollout, over a restart too, with its own loudness', async () => {
    const world = await start(NIGHT)
    world.running.set('hub', OLD)
    world.available('server', SERVER, NEW, ['hub'])
    await world.pass(MINUTE)
    await world.stop()
    await world.boot()
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
    expect(JSON.stringify(world.sent[0])).toContain(NEW)
    expect(world.sent[0]?.priority).toBe(4)
  })
})

describe('at night', () => {
  it('a success makes no sound', async () => {
    const world = await start(NIGHT)
    await rollNode(world, 'hub', NEW)
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.priority).toBe(2)
  })

  it('a failure keeps the loudness of its rule', async () => {
    const world = await start(NIGHT)
    world.updating('agent-a', OLD, NEW)
    world.landed('agent-a', OLD, NEW, OLD)
    await world.pass(5_000)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.priority).toBe(4)
  })
})
