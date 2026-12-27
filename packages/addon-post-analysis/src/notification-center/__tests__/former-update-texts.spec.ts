/**
 * The words an operator gave a message about updates before it became a list (planning#1607) are
 * still the ones he reads: through the real centre, from the event to the send.
 *
 * Disarm: answer `bodyKey` alone in `systemBodyKey`, or drop a `formerBodyKey` -> its case is red.
 */
import type { ClusterUpdateJob } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ROLLOUT_NODE_DEADLINE_MS, ROLLOUT_QUIET_MS } from '../update-rollout.js'
import { ncTable } from './support/nc-test-deps.js'
import { MINUTE, rollNode, RolloutWorld, SERVER } from './support/update-rollout-world.js'

const OLD = '1.2.499'
const NEW = '1.2.500'
const SETTLED = ROLLOUT_QUIET_MS + 2 * MINUTE

type Step = ClusterUpdateJob['steps'][number]
const step = (kind: Step['kind'], status: Step['status'], nodeId?: string, detail = ''): Step => ({
  kind,
  status,
  detail,
  fromVersion: OLD,
  ...(nodeId !== undefined ? { nodeId } : {}),
  ...(status === 'ok' || status === 'failed' ? { finishedAt: Date.now() } : {}),
})
const failedJob = (steps: ClusterUpdateJob['steps']): ClusterUpdateJob => ({
  id: 'job-1',
  state: 'failed',
  targetVersion: NEW,
  requestedBy: 'admin',
  startedAt: Date.now(),
  finishedAt: Date.now(),
  steps,
  skippedOffline: [],
})

const worlds: RolloutWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.stop()))
  vi.useRealTimers()
})

async function backupFails(world: RolloutWorld): Promise<void> {
  world.job = failedJob([
    step('backup', 'failed', undefined, 'no destination'),
    step('hub-server', 'pending', 'hub'),
  ])
  await world.pass(MINUTE)
}
async function nodeStops(world: RolloutWorld): Promise<void> {
  world.job = failedJob([
    step('hub-server', 'ok', 'hub'),
    step('agent-server', 'failed', 'agent-a', 'disk full'),
  ])
  await world.pass(MINUTE)
}
async function neverBack(world: RolloutWorld): Promise<void> {
  world.agent('agent-a', true)
  world.updating('agent-a', OLD, NEW)
  world.agent('agent-a', false)
  await world.pass(ROLLOUT_NODE_DEADLINE_MS + 2 * MINUTE)
}
async function oneLands(world: RolloutWorld): Promise<void> {
  await rollNode(world, 'agent-a', NEW, OLD)
  await world.pass(SETTLED)
}
async function oneOfTwoLands(world: RolloutWorld): Promise<void> {
  await rollNode(world, 'agent-b', NEW, OLD)
  await neverBack(world)
  await world.pass(SETTLED)
}
async function onlyAddonsLand(world: RolloutWorld): Promise<void> {
  world.addonUpdated('@dominevo/addon-example', '1.0.0', '1.1.0', 'hub')
  await neverBack(world)
  await world.pass(SETTLED)
}
async function oneWaits(world: RolloutWorld): Promise<void> {
  world.available('server', SERVER, NEW, ['agent-a'])
  // It is held for as long as a rollout may be installing it.
  await world.pass(SETTLED)
}

async function bodies(
  act: (world: RolloutWorld) => Promise<void>,
  texts: Readonly<Record<string, string>>,
): Promise<readonly string[]> {
  const world = await RolloutWorld.start('2026-12-24T10:00:00Z')
  worlds.push(world)
  await world.word(texts)
  await act(world)
  return world.sent.map(({ body }) => body)
}

describe('an update text the operator worded before the message became a list', () => {
  it.each([
    [
      'system.update-failed.body.step',
      'Stuck at {{toVersion}}: {{message}}',
      backupFails,
      `Stuck at ${NEW}: no destination`,
    ],
    [
      'system.update-failed.body.stopped',
      '{{nodeName}} is stuck: {{message}}',
      nodeStops,
      'Agent A is stuck: disk full',
    ],
    [
      'system.server-updated.body',
      '{{nodeName}} went from {{fromVersion}} to {{toVersion}}',
      oneLands,
      `Agent A went from ${OLD} to ${NEW}`,
    ],
    [
      'system.server-updated.body.someFailed',
      'Look at {{names}}',
      oneOfTwoLands,
      'Look at Agent A',
    ],
    [
      'system.server-updated.body.someFailed',
      'Only addons, look at {{names}}',
      onlyAddonsLand,
      'Only addons, look at Agent A',
    ],
    [
      'system.server-update-available.body.onNode',
      'Update {{nodeName}} to {{latestVersion}}',
      oneWaits,
      `Update Agent A to ${NEW}`,
    ],
  ] as const)('%s', async (key, words, act, said) => {
    expect(await bodies(act, { [key]: words })).toContain(said)
  })

  it('gives way to the words he gives the list', async () => {
    const said = await bodies(oneWaits, {
      'system.server-update-available.body.onNode': 'Old words',
      'system.server-update-available.body.list': 'New words',
    })
    expect(said).toEqual(['New words'])
  })

  it('is not used when he never touched it', async () => {
    const [said] = await bodies(oneWaits, {})
    expect(said).toBe(`Agent A:\n\u2022 Server 1.0.0 \u2192 ${NEW} \u2014 available`)
  })

  it('goes with the drawing when that one is cut, not alone', async () => {
    const world = await RolloutWorld.start('2026-12-24T10:00:00Z')
    worlds.push(world)
    await world.word({ 'system.server-update-available.body.list': 'New: {{list}}' })
    world.available('server', SERVER, `${NEW}-${'preview.'.repeat(8)}1`, ['agent-a'])
    await world.pass(SETTLED)
    const [payload] = [...ncTable(world.records, 'outbox').values()].map((row) => row['payload'])
    expect(payload).toMatchObject({ content: expect.anything(), drawnBesideBody: true })
    expect(payload).not.toHaveProperty('besideBody')
  })
})
