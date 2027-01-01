/**
 * A delete by track needs every row of the track: it walks the engine's cursor
 * to the end, and no query of it asks for more rows than the engine's page.
 */
import { RECORD_QUERY_MAX } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { kindRows, makeAnalyticsWorld } from '../../__tests__/fake-records.js'

const ALIASES = RECORD_QUERY_MAX + 203

async function worldWithAliases() {
  const { world, ledgers } = await makeAnalyticsWorld()
  for (let i = 0; i < ALIASES; i += 1) {
    const id = `alias-${String(i)}`
    await ledgers.trackAliases.upsertRow(id, { id, trackId: 'survivor', deviceId: 7, timestamp: i })
  }
  await ledgers.trackAliases.upsertRow('kept', {
    id: 'kept',
    trackId: 'other',
    deviceId: 7,
    timestamp: 1,
  })
  return { world, ledger: ledgers.trackAliases }
}

describe('event ledger delete by track', () => {
  it('deletes every row of a track, in pages', async () => {
    const { world, ledger } = await worldWithAliases()
    const before = world.queries.length

    const deleted = await ledger.deleteWhere({ whereIn: { trackId: ['survivor'] } })

    expect(deleted).toBe(ALIASES)
    expect(kindRows(world, 'track-aliases').map((row) => row.id)).toEqual(['kept'])
    const asked = world.queries.slice(before)
    expect(asked.length).toBeGreaterThan(1)
    expect(asked.every((query) => query.limit <= RECORD_QUERY_MAX)).toBe(true)
  })
})
