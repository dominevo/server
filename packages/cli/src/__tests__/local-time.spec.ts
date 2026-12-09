import { describe, expect, it } from 'vitest'
import { formatLocalTime } from '../mcp/local-time.js'

describe('formatLocalTime', () => {
  const instant = Date.UTC(2026, 11, 10, 1, 30)

  it('shows date, time and the zone, in the zone asked for', () => {
    expect(formatLocalTime(instant, 'UTC')).toBe('2026-12-10 01:30 UTC (UTC)')
    expect(formatLocalTime(instant, 'Europe/Rome')).toMatch(
      /^2026-12-10 02:30 (GMT\+1|CET) \(Europe\/Rome\)$/,
    )
  })
})
