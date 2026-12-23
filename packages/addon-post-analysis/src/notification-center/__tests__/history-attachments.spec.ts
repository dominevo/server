/** History names every file a delivery attached by kind; a row written before the field has none (planning#1289). */
import { NcHistoryEntrySchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { NcOutboxEntry } from '../outbox.js'
import { outboxEntryToHistory } from '../rules-provider.js'
import { NcTextCatalog } from '../text-catalog.js'

const AT = 1_753_000_000_000

function sentEntry(attachments?: NcOutboxEntry['payload']['attachments']): NcOutboxEntry {
  return {
    id: 'rule-1:ev-1:tgt-1',
    ruleId: 'rule-1',
    targetId: 'tgt-1',
    deviceId: 104,
    recordKind: 'object-event',
    recordId: 'ev-1',
    status: 'sent',
    attempts: 1,
    createdAt: AT,
    updatedAt: AT,
    nextAttemptAt: AT,
    payload: {
      ruleName: 'Person at gate',
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      subject: { deviceId: 104, className: 'person', zones: [], timestamp: AT },
      artifactIds: ['a1'],
      ...(attachments === undefined ? {} : { attachments }),
    },
  }
}

describe('history attachments', () => {
  it('projects each file by kind, with a file that was never stored', () => {
    const history = outboxEntryToHistory(
      new NcTextCatalog(),
      sentEntry([
        { kind: 'crop', cropOf: 'face', artifactId: 'a1' },
        { kind: 'clip' },
      ]),
    )
    expect(history.attachments).toEqual([
      { kind: 'crop', cropOf: 'face', artifactId: 'a1' },
      { kind: 'clip' },
    ])
    expect(NcHistoryEntrySchema.safeParse(history).success).toBe(true)
  })

  it('a row written before the field has no attachments key', () => {
    const history = outboxEntryToHistory(new NcTextCatalog(), sentEntry())
    expect(history).not.toHaveProperty('attachments')
    expect(NcHistoryEntrySchema.safeParse(history).success).toBe(true)
  })
})
