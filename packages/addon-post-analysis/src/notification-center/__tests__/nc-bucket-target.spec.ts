/**
 * A non-admin rule may address a notification bucket the caller can use (planning#1042), and only
 * that one. Disarm: drop the `listCallerUsableTargetIds` merge in `assertTargetsOwned` and the
 * "may address" row fails; accept every bucket and the "another bucket" row fails.
 */
import { describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcActionHandlers, type NcActionDeps } from '../nc-actions.js'
import { ncRecordKinds } from '../record-kinds.js'
import { NcRuleAiStore } from '../rule-ai-store.js'
import { NcRuleStore } from '../rule-store.js'
import { type NcSummaryRuleInput, NcSummaryRuleInputSchema } from '../summary/summary-rule.js'
import { NcSummaryStore } from '../summary/summary-store.js'
import { makeNcRecords } from './support/nc-test-deps.js'

const USER = { userId: 'u1', isAdmin: false }

function input(targetId: string): NcSummaryRuleInput {
  return NcSummaryRuleInputSchema.parse({
    name: 'Notte',
    deviceIds: [101],
    window: { kind: 'motion', quietSeconds: 120, maxWindowSeconds: 3600 },
    targets: [{ targetId }],
  })
}

function makeHandlers(
  usable: (() => Promise<readonly string[]>) | undefined,
  listBucketPosts?: NcActionDeps['listBucketPosts'],
) {
  const world = makeNcRecords()
  const logger = makeSilentLogger()
  let n = 0
  return makeNcActionHandlers({
    ruleStore: new NcRuleStore({
      kind: world.records.kind(ncRecordKinds.rules),
      logger,
    }),
    ruleAiStore: NcRuleAiStore.of(world.records, logger),
    logger,
    listCallerTargetIds: async () => ['t-own'],
    ...(usable === undefined ? {} : { listCallerUsableTargetIds: usable }),
    ...(listBucketPosts === undefined ? {} : { listBucketPosts }),
    listOwnHistory: async () => ({ entries: [], truncated: false }),
    snooze: {
      list: () => [],
      create: () => Promise.reject(new Error('unused')),
      cancel: () => Promise.resolve(),
    },
    summary: {
      store: new NcSummaryStore({
        kind: world.records.kind(ncRecordKinds['summary-rules']),
        logger,
        newId: () => `sum${(n += 1)}`,
      }),
      runNow: async () => ({ produced: 0, window: null }),
    },
  })
}

describe('a person addresses a rule to a bucket', () => {
  it('may address a bucket the caller can use', async () => {
    const handlers = makeHandlers(async () => ['dominevo-bucket-b1'])
    const out = await handlers['nc.upsertSummaryRule']({ rule: input('dominevo-bucket-b1') }, USER)
    expect(out.rule.ownerUserId).toBe('u1')
  })

  it('may not address another bucket', async () => {
    const handlers = makeHandlers(async () => ['dominevo-bucket-b1'])
    await expect(
      handlers['nc.upsertSummaryRule']({ rule: input('dominevo-bucket-b2') }, USER),
    ).rejects.toThrow(/target not owned/)
  })

  it('may not address a bucket when nothing says which are usable', async () => {
    const handlers = makeHandlers(undefined)
    await expect(
      handlers['nc.upsertSummaryRule']({ rule: input('dominevo-bucket-b1') }, USER),
    ).rejects.toThrow(/target not owned/)
  })
})

describe('external bucket posts in nc.listHistory', () => {
  const POST = {
    id: 'p1',
    bucketId: 'b1',
    bucketName: 'Family',
    senderUserId: 'u2',
    body: 'dinner',
    priority: 3,
    createdAt: 500,
    mine: { userId: 'u1', status: 'sent' as const },
    recipients: [],
  }

  it('serves the post to its recipient, asking the cap for THEIR posts only', async () => {
    const asked: unknown[] = []
    const handlers = makeHandlers(undefined, async (q) => {
      asked.push(q)
      return [POST]
    })
    const out = await handlers['nc.listHistory']({ limit: 50 }, USER)
    expect(out.entries.map((e) => e.id)).toEqual(['bucket-post:p1'])
    expect(asked).toEqual([{ userId: 'u1', all: false, limit: 50 }])
  })

  it('serves the page without them, and logs, when the cap cannot answer', async () => {
    const handlers = makeHandlers(undefined, async () => {
      throw new Error('cap down')
    })
    const out = await handlers['nc.listHistory']({ limit: 50 }, USER)
    expect(out.entries).toEqual([])
  })
})
