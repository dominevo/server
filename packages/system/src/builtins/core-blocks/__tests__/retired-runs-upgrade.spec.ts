import { createRecordsAccess, type RecordsAccess } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { RetiredRunsUpgrade } from '../timed-run/retired-runs-wiring.js'
import { recordingLogger } from './fixtures.js'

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

async function world(failing: Set<string>) {
  const w = makeRecordsWorld()
  await w.provider.init()
  const transport = w.transportFor('core-blocks')
  const records: RecordsAccess = createRecordsAccess({
    owner: 'core-blocks',
    transport: {
      ...transport,
      query: async (q) => {
        if (failing.has(q.kind)) throw new Error('the file is busy')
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
    blocks: () => [],
    saveCode: async () => undefined,
    schedulersChanged: async () => undefined,
    delay: async () => undefined,
  })
  const seen = () => log.lines.filter((l) => l.extras?.meta?.['id'] === 'b1').length
  const action = async () => (await records.kind(coreBlocksRecordKinds.actions).get('a1'))?.data
  return { upgrade, seen, action, asked: () => asked }
}

describe('when the stored "Run for" actions are converted', () => {
  it('blocks that could not be read are read again before the late load, whatever ran between', async () => {
    const failing = new Set(['blocks'])
    const w = await world(failing)
    await w.upgrade.beforeLoad()
    await w.upgrade.arm()
    expect(w.seen()).toBe(0)
    failing.clear()
    await w.upgrade.beforeLoad()
    expect(w.seen()).toBe(1)
    await w.upgrade.beforeLoad()
    expect(w.seen()).toBe(1)
  })

  it('the other rows are tried again after boot, and the registry is asked until it answers', async () => {
    const failing = new Set(['actions'])
    const w = await world(failing)
    await w.upgrade.beforeLoad()
    failing.clear()
    await w.upgrade.arm()
    expect((await w.action())?.steps).toMatchObject([
      { actionId: 'switch.on', onFor: { seconds: 120 } },
    ])
    expect(w.asked()).toBe(2)
  })
})
