/**
 * What an update must never get wrong (planning#1580, D1253): a node lost between
 * two versions, a failure charged to a node that is fine, a verdict taken from a
 * read that failed, a failure worded as a success, a message lost by a stop.
 */
import { type ClusterUpdateJob, scheduleForSendTimes } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ROLLOUT_NODE_DEADLINE_MS, ROLLOUT_QUIET_MS } from '../update-rollout.js'
import { ncTable } from './support/nc-test-deps.js'
import {
  MINUTE,
  rollNode,
  RolloutWorld,
  SERVER,
  UPDATE_KINDS,
} from './support/update-rollout-world.js'

const DAY = '2026-12-24T10:00:00Z'
const NIGHT = '2026-12-24T01:00:00Z'
const OLD = '1.2.499'
const NEW = '1.2.500'
const NEXT = '1.2.501'
const SETTLED = ROLLOUT_QUIET_MS + 2 * MINUTE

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

type Step = ClusterUpdateJob['steps'][number]

function step(
  kind: Step['kind'],
  status: Step['status'],
  nodeId?: string,
  detail = '',
): ClusterUpdateJob['steps'][number] {
  return {
    kind,
    status,
    detail,
    fromVersion: OLD,
    ...(nodeId !== undefined ? { nodeId } : {}),
    ...(status === 'ok' || status === 'failed' ? { finishedAt: Date.now() } : {}),
  }
}

function job(state: ClusterUpdateJob['state'], steps: ClusterUpdateJob['steps']): ClusterUpdateJob {
  return {
    id: 'job-1',
    state,
    targetVersion: NEW,
    requestedBy: 'admin',
    startedAt: Date.now(),
    ...(state === 'running' ? {} : { finishedAt: Date.now() }),
    steps,
    skippedOffline: [],
  }
}

const failures = (world: RolloutWorld): readonly string[] =>
  world.sent.filter((message) => /failed/i.test(message.title)).map((message) => message.title)

describe('a node that starts the next version while the last one settles', () => {
  it('is not pulled back by the finished job: its failure is still announced', async () => {
    const world = await start(DAY)
    world.job = job('running', [step('agent-server', 'running', 'agent-a')])
    await world.pass(MINUTE)
    world.running.set('agent-a', NEW)
    world.job = job('succeeded', [step('agent-server', 'ok', 'agent-a')])
    await world.pass(MINUTE)
    world.updating('agent-a', NEW, NEXT)
    await world.pass(ROLLOUT_NODE_DEADLINE_MS + 2 * MINUTE)
    expect(failures(world)).toEqual([expect.stringContaining('Agent A')])
    expect(world.sent.some((message) => message.body.includes(NEXT))).toBe(true)
  })

  it('also when the finished step is read only after the node moved on', async () => {
    const world = await start(DAY)
    world.job = job('running', [step('agent-server', 'running', 'agent-a')])
    await world.pass(MINUTE)
    world.running.set('agent-a', NEW)
    world.job = job('succeeded', [step('agent-server', 'ok', 'agent-a')])
    await world.pass(1_000)
    world.updating('agent-a', NEW, NEXT)
    await world.pass(ROLLOUT_NODE_DEADLINE_MS + 2 * MINUTE)
    expect(failures(world)).toEqual([expect.stringContaining('Agent A')])
    // The version it did reach is still told.
    expect(world.sent.some((message) => message.body.includes(`(was ${OLD})`))).toBe(true)
  })
})

describe('a job that stops at a step that is no server', () => {
  const DETAIL = 'the package store refused the addon'

  async function addonsStop(hub: 'ok' | 'skipped'): Promise<RolloutWorld> {
    const world = await start(DAY)
    const servers = [step('hub-server', hub, 'hub'), step('agent-server', 'ok', 'agent-a')]
    world.job = job('running', [...servers, step('addons', 'running')])
    await world.pass(MINUTE)
    world.job = job('failed', [...servers, step('addons', 'failed', undefined, DETAIL)])
    await world.pass(MINUTE)
    return world
  }

  it.each([
    'ok',
    'skipped',
  ] as const)('names the addons, never the hub (hub step %s), at once and in the final message', async (hub) => {
    const world = await addonsStop(hub)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toMatch(/addon/i)
    expect(world.sent[0]?.title).not.toContain('Hub')
    expect(world.sent[0]?.body).toContain(DETAIL)
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(2)
    expect(world.sent[1]?.body).toContain('Agent A')
    expect(world.sent[1]?.body).toContain(DETAIL)
    expect(world.sent[1]?.body).not.toContain('Not updated')
  })

  it('a backup that failed is a backup that failed', async () => {
    const world = await start(DAY)
    world.job = job('failed', [
      step('backup', 'failed', undefined, 'no destination'),
      step('hub-server', 'pending', 'hub'),
    ])
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toMatch(/backup/i)
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
  })
})

describe('a job that cannot be read', () => {
  it('fails no node it may still be driving', async () => {
    const world = await start(DAY)
    world.job = job('running', [step('agent-server', 'running', 'agent-a')])
    world.updating('agent-a', OLD, NEW)
    await world.pass(ROLLOUT_NODE_DEADLINE_MS - MINUTE)
    world.jobReadable = false
    await world.pass(5 * MINUTE)
    expect(world.sent).toEqual([])
    world.jobReadable = true
    world.job = job('succeeded', [step('agent-server', 'ok', 'agent-a')])
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
    expect(failures(world)).toEqual([])
  })

  it('does not hide a node for ever: past the time a job gives it, it failed', async () => {
    const world = await start(DAY)
    world.jobReadable = false
    world.updating('agent-a', OLD, NEW)
    await world.pass(40 * MINUTE)
    expect(failures(world)).toHaveLength(1)
  })
})

describe('the words of the operator', () => {
  const template = {
    title: '{{nodeName}} done',
    body: '{{nodeName}} updated to {{toVersion}}',
  }

  it('are never put on a failure', async () => {
    const world = await start(DAY, UPDATE_KINDS, { template })
    world.updating('agent-a', OLD, NEW)
    world.landed('agent-a', OLD, NEW, OLD)
    await world.pass(5_000)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toMatch(/failed.*Agent A/)
    expect(world.sent[0]?.body).not.toContain('updated to')
  })

  it('are not put on a final message that names a failure', async () => {
    const world = await start(DAY, UPDATE_KINDS, { template })
    world.updating('agent-a', OLD, NEW)
    world.landed('agent-a', OLD, NEW, OLD)
    await rollNode(world, 'hub', NEW)
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(2)
    expect(world.sent[1]?.body).toMatch(/Not updated: Agent A/)
  })

  it('name every node of a success', async () => {
    const world = await start(DAY, UPDATE_KINDS, {
      template: { ...template, body: '{{nodeName}} from {{fromVersion}} to {{toVersion}}' },
    })
    await rollNode(world, 'hub', NEW)
    await rollNode(world, 'agent-a', NEW)
    await world.pass(SETTLED)
    expect(world.sent.map((message) => message.body)).toEqual([
      `Hub, Agent A from ${OLD} to ${NEW}`,
    ])
  })
})

describe('a stop before the message was written', () => {
  it('a failure the queue refused is sent by the next process, once', async () => {
    const world = await start(DAY)
    world.outboxRefuses = true
    world.updating('agent-a', OLD, NEW)
    world.landed('agent-a', OLD, NEW, OLD)
    await world.pass(2_000)
    await world.stop()
    world.outboxRefuses = false
    await world.boot()
    await world.pass(MINUTE)
    expect(failures(world)).toHaveLength(1)
    await world.pass(30 * MINUTE)
    expect(world.sent).toHaveLength(1)
  })

  it('the settled message too', async () => {
    const world = await start(DAY)
    await rollNode(world, 'hub', NEW)
    world.outboxRefuses = true
    await world.pass(ROLLOUT_QUIET_MS)
    await world.stop()
    world.outboxRefuses = false
    await world.boot()
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain(NEW)
  })

  it('an "update available" too', async () => {
    const world = await start(DAY)
    world.running.set('hub', OLD)
    world.available('server', SERVER, NEW, ['hub'])
    await world.pass(ROLLOUT_QUIET_MS - MINUTE)
    world.outboxRefuses = true
    await world.pass(90_000)
    await world.stop()
    world.outboxRefuses = false
    await world.boot()
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
  })

  it('a message the queue holds is not sent again when its mark was lost', async () => {
    const world = await start(DAY)
    world.updating('agent-a', OLD, NEW)
    world.landed('agent-a', OLD, NEW, OLD)
    // The mark as it stands before the queue answers: the write that removes it is lost.
    const marks = [...ncTable(world.records, 'update-rollouts').entries()]
    await world.pass(5_000)
    expect(world.sent).toHaveLength(1)
    await world.stop()
    for (const [id, data] of marks) world.records.seed('update-rollouts', { id, data })
    await world.boot()
    await world.pass(30 * MINUTE)
    expect(world.sent).toHaveLength(1)
  })
})

describe('a rule that groups (the default of a system rule)', () => {
  const grouping = { groupWithinSec: undefined }

  async function twoRollouts(at: string): Promise<RolloutWorld> {
    const world = await start(at, UPDATE_KINDS, grouping)
    await rollNode(world, 'hub', NEW)
    world.landed('agent-a', NEW, NEXT)
    world.landed('hub', NEW, NEXT)
    world.landed('agent-b', OLD, NEW)
    return world
  }

  it('two successes at night are one silent message', async () => {
    const world = await twoRollouts(NIGHT)
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain(NEW)
    expect(world.sent[0]?.body).toContain(NEXT)
    expect(world.sent[0]?.priority).toBe(2)
  })

  it('a burst with a failure keeps the loudness of its rule and its own words', async () => {
    const world = await start(NIGHT, UPDATE_KINDS, {
      ...grouping,
      template: { body: '{{nodeName}} updated to {{toVersion}}' },
    })
    world.landed('agent-a', OLD, NEW, OLD)
    world.landed('agent-b', OLD, NEW, OLD)
    await world.pass(MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.priority).toBe(4)
    expect(world.sent[0]?.body).toContain('Agent A')
    expect(world.sent[0]?.body).toContain('Agent B')
    expect(world.sent[0]?.body).not.toContain('updated to')
  })
})

describe('a rule that only sends a summary', () => {
  const summary = {
    systemEventDelivery: {
      mode: 'summary',
      // 11:00 UTC: an hour after the start.
      schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 11 * 60 }], 'UTC'),
    },
  }

  it('reports the failure in it, until the node runs a version it was asked', async () => {
    const world = await start(DAY, UPDATE_KINDS, summary)
    world.updating('agent-a', OLD, NEW)
    world.landed('agent-a', OLD, NEW, OLD)
    await world.pass(5_000)
    expect(world.sent).toEqual([])
    await world.pass(61 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain('Agent A')
    expect(world.sent[0]?.body).toContain(NEW)
    expect(world.sent[0]?.body).toMatch(/failed/i)
    await rollNode(world, 'agent-a', NEW)
    await world.pass(24 * 60 * MINUTE)
    expect(world.sent.slice(1).some((message) => /failed/i.test(message.body))).toBe(false)
  })

  it('reports a step that failed too', async () => {
    const world = await start(DAY, UPDATE_KINDS, summary)
    world.job = job('failed', [step('addons', 'failed', undefined, 'no space left')])
    await world.pass(61 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain('no space left')
  })
})
