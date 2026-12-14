import { makeInMemoryRecords, type RecordKindHandle } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  createAuditWriter,
  listMediaAudit,
  type MediaAuditBody,
  mediaLibraryRecordKinds,
} from '../audit-ledger.js'
import { recordingLogger } from './helpers.js'

async function world(): Promise<{
  readonly mem: ReturnType<typeof makeInMemoryRecords>
  readonly logger: ReturnType<typeof recordingLogger>
  readonly writer: ReturnType<typeof createAuditWriter>
  readonly kind: RecordKindHandle<MediaAuditBody>
}> {
  const mem = makeInMemoryRecords('media-library')
  await mem.records.declare(mediaLibraryRecordKinds)
  const kind = mem.records.kind(mediaLibraryRecordKinds.audit)
  const logger = recordingLogger()
  let n = 0
  let clock = 1_000
  const writer = createAuditWriter({
    kind,
    logger,
    now: () => (clock += 1),
    newId: () => `row-${(n += 1)}`,
  })
  return { mem, logger, writer, kind }
}

describe('media-library audit writer', () => {
  it('writes a row for an action that FAILED, with its reason', async () => {
    const { writer, kind } = await world()
    await writer.record({
      action: 'subtitle-fetch',
      actorUserId: 'u-3',
      subject: { kind: 'item', id: 'ep-9' },
      outcome: 'failed',
      reason: 'quota exhausted',
      detail: { language: 'it' },
    })
    const page = await listMediaAudit(kind, { limit: 10 })
    expect(page.rows).toHaveLength(1)
    expect(page.rows[0]).toMatchObject({
      source: 'media-library',
      action: 'subtitle-fetch',
      actorUserId: 'u-3',
      outcome: 'failed',
      reason: 'quota exhausted',
      subject: { kind: 'item', id: 'ep-9' },
      detail: { language: 'it' },
    })
  })

  it('the system acts when nobody asked', async () => {
    const { writer, kind } = await world()
    await writer.record({ action: 'follow-sweep', outcome: 'ok', detail: { followed: 0 } })
    const [row] = (await listMediaAudit(kind, { limit: 10 })).rows
    expect(row?.actorUserId).toBe('system')
  })

  it('never throws when the store refuses, and says so loudly', async () => {
    const { writer, mem, logger } = await world()
    mem.failWrites(true)
    await expect(writer.record({ action: 'scan-started', outcome: 'ok' })).resolves.toBeUndefined()
    const line = logger.lines.find((l) => l.message === 'audit row not written')
    expect(line?.level).toBe('error')
  })

  it('an unreadable store is an error for the aggregator to name, never an empty page', async () => {
    const { mem, kind } = await world()
    mem.failReads(true)
    await expect(listMediaAudit(kind, { limit: 10 })).rejects.toThrow()
  })

  it('pages newest first with the cursor and filters', async () => {
    const { writer, kind } = await world()
    for (let i = 0; i < 4; i += 1) await writer.record({ action: 'follow', outcome: 'ok' })
    await writer.record({ action: 'unfollow', outcome: 'ok' })
    const first = await listMediaAudit(kind, { limit: 2, action: 'follow' })
    expect(first.hasMore).toBe(true)
    const last = first.rows[1]
    if (last === undefined) throw new Error('no row')
    const rest = await listMediaAudit(kind, {
      limit: 10,
      action: 'follow',
      cursor: { at: last.at, id: last.id },
    })
    expect(rest.rows).toHaveLength(2)
    expect(rest.rows.every((r) => r.at < last.at)).toBe(true)
  })
})
