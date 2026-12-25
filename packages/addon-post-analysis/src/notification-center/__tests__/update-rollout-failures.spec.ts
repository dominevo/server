/**
 * What an update must never get wrong (planning#1580, D1253): a node lost between
 * two versions, a failure charged to a node that is fine, a verdict taken from a
 * read that failed, a failure worded as a success, a message lost by a stop.
 */
import { type ClusterUpdateJob, scheduleForSendTimes } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLANNED_UPDATE_RETURN_DEADLINE_MS } from '../planned-update-return.js'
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

/** A rule that sends nothing but its summary, at 11:00 UTC: an hour after the start. */
const summaryOnly = {
  systemEventDelivery: {
    mode: 'summary',
    schedule: scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 11 * 60 }], 'UTC'),
  },
}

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

/** It restarts for the update and stays offline; it was online before. */
function notComingBack(world: RolloutWorld): void {
  world.agent('agent-a', true)
  world.updating('agent-a', OLD, NEW)
  world.agent('agent-a', false)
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
    expect(world.sent.some((message) => message.body.includes(`${OLD} → ${NEW}`))).toBe(true)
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
    expect(world.sent[1]?.body).toMatch(/Hub:\n(• Server .*\n)?• Addons → .* — failed: /)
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

describe('a job that stops at a node already on the version', () => {
  const DETAIL = 'restart still required'

  async function stopAtNode(world: RolloutWorld): Promise<void> {
    const hub = step('hub-server', 'ok', 'hub')
    world.running.set('agent-a', NEW)
    world.job = job('running', [hub, step('agent-server', 'running', 'agent-a')])
    // The next re-read of standing failures falls before the rollout settles.
    await world.pass(8 * MINUTE)
    world.job = job('failed', [hub, step('agent-server', 'failed', 'agent-a', DETAIL)])
    await world.pass(MINUTE)
  }

  it('stays failed in the final message: its version was not what failed', async () => {
    const world = await start(DAY)
    await stopAtNode(world)
    expect(failures(world)).toEqual([expect.stringContaining('Agent A')])
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(2)
    expect(world.sent[1]?.body).toMatch(/Agent A:\n• Server .* — failed: /)
  })

  it('is reported by a summary-only rule, until an update lands on it', async () => {
    const world = await start(DAY, ['server-updated'], summaryOnly)
    await stopAtNode(world)
    await world.pass(53 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toMatch(/failed/i)
    expect(world.sent[0]?.body).toContain('Agent A')
    await rollNode(world, 'agent-a', NEXT)
    await world.pass(24 * 60 * MINUTE)
    expect(world.sent.slice(1).some((message) => /failed/i.test(message.body))).toBe(false)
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

describe('a job that runs for hours', () => {
  it('is one message, when it is over: neither the time nor one failed read ends it', async () => {
    const world = await start(DAY)
    const steps = (done: number): ClusterUpdateJob['steps'] => [
      step('hub-server', 'ok', 'hub'),
      step('agent-server', done > 0 ? 'ok' : 'running', 'agent-a'),
      step('agent-server', done > 1 ? 'ok' : done > 0 ? 'running' : 'pending', 'agent-b'),
      step('agent-server', done > 2 ? 'ok' : done > 1 ? 'running' : 'pending', 'agent-c'),
    ]
    world.job = job('running', steps(0))
    world.available('addon', '@example/addon-x', '2.0.0', ['hub'])
    await world.pass(100 * MINUTE)
    world.job = { ...world.job, steps: steps(1) }
    await world.pass(100 * MINUTE)
    world.job = { ...world.job, steps: steps(2) }
    await world.pass(30 * MINUTE)
    world.jobReadable = false
    await world.pass(MINUTE)
    world.jobReadable = true
    // Longer than the bound, with nothing new: the job still reads as running.
    await world.pass(200 * MINUTE)
    expect(world.sent).toEqual([])
    world.job = { ...world.job, state: 'succeeded', finishedAt: Date.now(), steps: steps(3) }
    await world.pass(30 * MINUTE)
    const settled = world.sent.filter((message) => message.body.includes('Agent A'))
    expect(settled).toHaveLength(1)
    expect(settled[0]?.body).toContain('Agent C')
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

  it.each([
    'server-updated',
    'node-updating',
  ] as const)('are not put on a node that did not come back (rule on %s)', async (kind) => {
    const world = await start(DAY, [kind], { template })
    notComingBack(world)
    await world.pass(PLANNED_UPDATE_RETURN_DEADLINE_MS + 5_000)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.title).toContain('Agent A')
    expect(world.sent[0]?.title).not.toContain('done')
    expect(world.sent[0]?.body).toContain('did not come back')
  })

  it('are not put on a final message that names a failure', async () => {
    const world = await start(DAY, UPDATE_KINDS, { template })
    world.updating('agent-a', OLD, NEW)
    world.landed('agent-a', OLD, NEW, OLD)
    await rollNode(world, 'hub', NEW)
    await world.pass(SETTLED)
    expect(world.sent).toHaveLength(2)
    expect(world.sent[1]?.body).toMatch(/Agent A:\n• Server .* — failed: /)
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
    // Refused at first, so that the mark is really stored before it is removed.
    world.outboxRefuses = true
    world.updating('agent-a', OLD, NEW)
    world.landed('agent-a', OLD, NEW, OLD)
    await world.pass(2_000)
    const stored = (): [string, Record<string, unknown>][] =>
      [...ncTable(world.records, 'update-rollouts').entries()].filter(([id]) =>
        id.startsWith('update-failed:'),
      )
    const marks = stored()
    expect(marks).toHaveLength(1)
    world.outboxRefuses = false
    await world.pass(3 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(stored()).toEqual([])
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
  it('reports the failure in it, until the node runs a version it was asked', async () => {
    const world = await start(DAY, UPDATE_KINDS, summaryOnly)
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

  it('reports a node that did not come back', async () => {
    const world = await start(DAY, ['server-updated'], summaryOnly)
    notComingBack(world)
    await world.pass(61 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toMatch(/failed/i)
    expect(world.sent[0]?.body).toContain(NEW)
  })

  it('no longer reports a node that came late on the version, its landing lost', async () => {
    const world = await start(DAY, UPDATE_KINDS, summaryOnly)
    world.updating('agent-a', OLD, NEW)
    await world.pass(ROLLOUT_NODE_DEADLINE_MS + 10 * MINUTE)
    world.running.set('agent-a', NEW)
    await world.pass(24 * 60 * MINUTE)
    expect(world.sent.filter((message) => /failed/i.test(message.body))).toEqual([])
  })

  it('reports a step that failed too', async () => {
    const world = await start(DAY, UPDATE_KINDS, summaryOnly)
    world.job = job('failed', [step('addons', 'failed', undefined, 'no space left')])
    await world.pass(61 * MINUTE)
    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.body).toContain('no space left')
  })
})
