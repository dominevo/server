import { describe, expect, it, vi } from 'vitest'
import {
  collectMediaReaders,
  collectMediaReadersOfTargetIds,
  type MediaReaderTarget,
} from '../media-readers.js'

const logger = () => ({ warn: vi.fn() })

describe('collectMediaReaders', () => {
  it("lists the target owner, the group members' owners and the rule owner", async () => {
    const members: Record<string, MediaReaderTarget> = {
      m1: { id: 'm1', ownerUserId: 'carol' },
      m2: { id: 'm2' },
    }
    const out = await collectMediaReaders(
      {
        resolveTarget: async (id) => members[id] ?? null,
        ruleOwnerOf: async () => 'bob',
        logger: logger(),
        deviceId: 7,
        ruleId: 'r1',
      },
      [{ id: 'g', ownerUserId: 'alice', memberIds: ['m1', 'm2'] }],
    )
    expect(out).toEqual(['alice', 'carol', 'bob'])
  })

  it('a failing member read is logged with the device and costs only that member', async () => {
    const log = logger()
    const out = await collectMediaReaders(
      {
        resolveTarget: async () => {
          throw new Error('boom')
        },
        ruleOwnerOf: async () => 'bob',
        logger: log,
        deviceId: 7,
        ruleId: 'r1',
      },
      [{ id: 'g', memberIds: ['m1'] }],
    )
    expect(out).toEqual(['bob'])
    expect(log.warn.mock.calls[0]![1]).toMatchObject({ tags: { deviceId: 7 } })
  })
})

describe('collectMediaReadersOfTargetIds', () => {
  it('resolves the rule target ids through the catalog, and names an unknown one', async () => {
    const log = logger()
    const out = await collectMediaReadersOfTargetIds(
      {
        listTargets: async () => [
          { id: 't1', ownerUserId: 'alice' },
          { id: 't2', ownerUserId: 'carol' },
        ],
        ruleOwnerOf: async () => undefined,
        logger: log,
        deviceId: 7,
        ruleId: 'r1',
      },
      ['t1', 't2', 'gone'],
    )
    expect(out).toEqual(['alice', 'carol'])
    expect(log.warn.mock.calls[0]![1]).toMatchObject({
      tags: { deviceId: 7 },
      meta: { targetId: 'gone' },
    })
  })
})
