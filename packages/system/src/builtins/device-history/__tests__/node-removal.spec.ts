/**
 * `node-removal-hook` of device-history (#265): forgetting a node purges the
 * series whose subject is that node, through the same purge path as a deleted
 * device; the hub is refused; other subjects are untouched.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { type Harness, makeHarness } from './support/harness.js'
import { createNodeRemovalHook } from '../node-removal.js'
import { recordingLogger } from './support/real-door.js'

let h: Harness | undefined
afterEach(async () => {
  await h?.close()
  h = undefined
})

const KEY = 'addon:prod/load'

async function seed(harness: Harness) {
  await harness.runtime.ingest.declareSeries('prod', {
    name: 'load',
    subjectKind: 'node',
    kind: 'gauge',
    displayName: 'Load',
    ingest: 'points',
  })
  const ts = harness.now()
  await harness.runtime.ingest.record('prod', [
    { key: KEY, subject: { kind: 'node', nodeId: 'agent-1' }, scope: '', ts, value: 1 },
    { key: KEY, subject: { kind: 'node', nodeId: 'agent-2' }, scope: '', ts, value: 2 },
    { key: KEY, subject: { kind: 'node', nodeId: 'hub' }, scope: '', ts, value: 3 },
  ])
  await harness.runtime.flushNow()
}

describe('device-history node-removal-hook', () => {
  it('purges the series of the forgotten node only, and is idempotent', async () => {
    h = await makeHarness()
    await seed(h)
    const hook = createNodeRemovalHook({
      removeNode: (nodeId) => h!.runtime.removeNode(nodeId),
      logger: recordingLogger([]),
    })
    const r = await hook.onNodeRemoved({ nodeId: 'agent-1', removedAt: 1 })
    expect(r.counts).toEqual({ series: 1 })
    expect(await h.runtime.store.findSeries(KEY, 'n:agent-1', '')).toBeNull()
    expect(await h.runtime.store.findSeries(KEY, 'n:agent-2', '')).not.toBeNull()
    expect(await h.runtime.store.findSeries(KEY, 'n:hub', '')).not.toBeNull()
    expect((await hook.onNodeRemoved({ nodeId: 'agent-1', removedAt: 1 })).counts).toEqual({
      series: 0,
    })
  })

  it('refuses the hub', async () => {
    h = await makeHarness()
    await seed(h)
    const hook = createNodeRemovalHook({
      removeNode: (nodeId) => h!.runtime.removeNode(nodeId),
      logger: recordingLogger([]),
    })
    expect((await hook.onNodeRemoved({ nodeId: 'hub', removedAt: 1 })).counts).toEqual({
      series: 0,
    })
    expect(await h.runtime.store.findSeries(KEY, 'n:hub', '')).not.toBeNull()
  })
})
