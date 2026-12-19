import { describe, expect, it } from 'vitest'
import { formatLogLine, type RawLogEntry, toLogLine } from '../logs.js'

const BEARER = 'Bearer abcdefghijklmnopqrstuvwxyz0123456789'
const QUERY_TOKEN = 'q1w2e3r4t5y6u7i8'
const PASSWORD = 'hunter2hunter2'

function entry(message: string, meta: Record<string, unknown>): RawLogEntry {
  return {
    atMs: 1_700_000_000_000,
    level: 'info',
    message,
    tags: { deviceId: '7' },
    meta,
  }
}

describe('toLogLine scrubs what the report would carry', () => {
  it('drops a bearer token, a token= query param and a password meta key', () => {
    const line = toLogLine(
      entry(`fetch https://hub.example/snap?token=${QUERY_TOKEN}&x=1 with ${BEARER}`, {
        password: PASSWORD,
        nested: { note: `retry with ${BEARER}` },
        attempt: 2,
      }),
      'UTC',
    )
    const rendered = formatLogLine(line)
    expect(rendered).not.toContain(BEARER)
    expect(rendered).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789')
    expect(rendered).not.toContain(QUERY_TOKEN)
    expect(rendered).not.toContain(PASSWORD)
    expect(rendered).toContain('attempt')
    expect(rendered).toContain('[deviceId=7]')
  })
})
