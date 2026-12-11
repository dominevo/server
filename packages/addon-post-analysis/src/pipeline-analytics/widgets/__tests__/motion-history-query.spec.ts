import { describe, it, expect } from 'vitest'
import { motionHistoryQuery, MOTION_HISTORY_QUERY_LIMIT } from '../motion-history-query.js'

describe('motionHistoryQuery (planning#728)', () => {
  it('asks the slim projection: the chart reads timestamps, not the per-second timeline or regions', () => {
    const query = motionHistoryQuery(1_000)
    expect(query).toEqual({ since: 1_000, limit: MOTION_HISTORY_QUERY_LIMIT, projection: 'slim' })
    expect(MOTION_HISTORY_QUERY_LIMIT).toBe(5000)
  })
})
