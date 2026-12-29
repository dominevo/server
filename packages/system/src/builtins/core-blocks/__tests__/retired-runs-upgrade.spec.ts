import { codeFingerprint, createRecordsAccess, type RecordsAccess } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import type { LiveBlock } from '../timed-run/retired-runs-conversion.js'
import { RETIRED_RUNS_MAX_ATTEMPTS, RetiredRunsUpgrade } from '../timed-run/retired-runs-wiring.js'
import { recordingLogger } from './fixtures.js'
import { oldCode, recipeOf, run, when } from './retired-code.js'

const SCRIPT = {
  name: 'Script',
  enabled: true,
  updatedAt: 1,
  block: { name: 'Script', code: "go('timedRun.runForMinutes')" },
}
const ACTION = {
  name: 'Porch',
  steps: [
    {
      kind: 'command',
      target: { kind: 'devices', ids: [4] },
      actionId: 'timedRun.runForMinutes',
      args: { duration: 2 },
    },
  ],
  createdAt: 1,
  updatedAt: 1,
}

interface UpgradeWorld {
  readonly failing: Set<string>
  /** What the block store holds in memory; null until it has loaded. */
  loaded: LiveBlock[] | null
}

async function world(failingKinds: readonly string[] = []) {
  const w = makeRecordsWorld()
  await w.provider.init()
  const state: UpgradeWorld = { failing: new Set(failingKinds), loaded: null }
  const transport = w.transportFor('core-blocks')
  const records: RecordsAccess = createRecordsAccess({
    owner: 'core-blocks',
    transport: {
      ...transport,
      query: async (q) => {
        if (state.failing.has(q.kind)) throw new Error('the file is busy')
        return transport.query(q)
      },
    },
    secrets: null,
  })
  await records.declare(coreBlocksRecordKinds)
  await transport.put({ kind: 'blocks', record: { id: 'b1', data: SCRIPT } })
  await transport.put({ kind: 'actions', record: { id: 'a1', data: ACTION } })
  const log = recordingLogger()
  let registryUp = false
  let asked = 0
  let waits = 0
  const saved: { id: string; code: string; readAt: number }[] = []
  let refuseSaves = 0
  const upgrade = new RetiredRunsUpgrade({
    records,
    logger: log.logger,
    isDisposed: () => false,
    fountainIds: async () => {
      asked += 1
      if (!registryUp) {
        registryUp = true
        throw new Error('not up yet')
      }
      return []
    },
    blocksLoaded: () => state.loaded !== null,
    blocks: () => state.loaded ?? [],
    saveCode: async (id, code, readAt) => {
      if (refuseSaves > 0) {
        refuseSaves -= 1
        throw new Error('the compiler is not ready')
      }
      saved.push({ id, code, readAt })
      state.loaded = (state.loaded ?? []).map((b) => (b.id === id ? { ...b, code } : b))
    },
    schedulersChanged: async () => undefined,
    delay: async () => {
      waits += 1
    },
  })
  const seen = () => log.lines.filter((l) => l.extras?.meta?.['id'] === 'b1').length
  const action = async () => (await records.kind(coreBlocksRecordKinds.actions).get('a1'))?.data
  return {
    state,
    upgrade,
    seen,
    action,
    saved,
    refuse: (times: number) => {
      refuseSaves = times
    },
    asked: () => asked,
    waits: () => waits,
  }
}

const LIVE = (id: string): LiveBlock => {
  const code = oldCode('Porch', { when, actions: [run([4], 5)] })
  return { id, name: 'Porch', code, updatedAt: 100, generatedHash: codeFingerprint(code) }
}

describe('when the stored "Run for" actions are converted', () => {
  it('blocks that could not be read are read again before the late load, whatever ran between', async () => {
    const w = await world(['blocks'])
    await w.upgrade.beforeLoad()
    await w.upgrade.arm()
    expect(w.seen()).toBe(0)
    w.state.failing.clear()
    await w.upgrade.beforeLoad()
    expect(w.seen()).toBe(1)
    await w.upgrade.beforeLoad()
    expect(w.seen()).toBe(1)
  })

  it('the other rows are tried again after boot, and the registry is asked until it answers', async () => {
    const w = await world(['actions'])
    await w.upgrade.beforeLoad()
    w.state.failing.clear()
    await w.upgrade.arm()
    expect((await w.action())?.steps).toMatchObject([
      { actionId: 'switch.on', onFor: { seconds: 120 } },
    ])
    expect(w.asked()).toBe(2)
  })

  it('blocks that could not be read, then loaded all the same, are converted without a restart', async () => {
    const w = await world(['blocks'])
    await w.upgrade.beforeLoad()
    w.state.failing.clear()
    w.state.loaded = [LIVE('p1')]
    w.refuse(1)
    await w.upgrade.arm()
    expect(w.saved.map(({ id, readAt }) => [id, readAt])).toEqual([['p1', 100]])
    expect(recipeOf(w.saved[0]?.code)).toMatchObject({
      actions: [{ actionId: 'switch.on', onFor: { seconds: 300 } }],
    })
    // done: a later pass finds nothing and saves nothing
    await w.upgrade.arm()
    expect(w.saved).toHaveLength(1)
  })

  it('blocks loaded long after the start are converted when they are, even after it gave up', async () => {
    const w = await world(['blocks'])
    await w.upgrade.beforeLoad()
    await w.upgrade.arm()
    expect(w.waits()).toBe(RETIRED_RUNS_MAX_ATTEMPTS - 1)
    w.state.loaded = [LIVE('p1')]
    await w.upgrade.arm()
    expect(w.saved).toHaveLength(1)
  })

  it('a conversion that breaks before the load does not throw', async () => {
    const w = await world()
    Object.defineProperty(w.upgrade, 'units', {
      get: () => {
        throw new Error('broken')
      },
    })
    await expect(w.upgrade.beforeLoad()).resolves.toBeUndefined()
  })
})
