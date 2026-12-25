/**
 * The transport carries shared references and web addresses: one long address, sent once and named
 * thousands of times, is a document of many megabytes once written (planning#765). It is refused on
 * its size, before anything writes it. Counted, not timed.
 */
import { DASHBOARD_BOUNDS, DashboardContentSchema } from '@dominevo/types'
import SuperJSON from 'superjson'
import { afterEach, describe, expect, it, vi } from 'vitest'

const NAMES = 5_000

function received(later: unknown): unknown {
  const sent = { title: 'Mine', pages: [{ id: 'pageaaaa', title: 'Home', later }] }
  const wire = new SuperJSON({ dedupe: true }).stringify(sent)
  // Small on the wire: no limit on the request stops it.
  expect(wire.length).toBeLessThan(DASHBOARD_BOUNDS.bytes)
  return SuperJSON.parse(wire)
}

describe('a dashboard that names one long address thousands of times', () => {
  afterEach(() => vi.restoreAllMocks())

  it('is refused after a bounded number of looks, and the address is never written', () => {
    const address = new URL(`https://example.com/${'a'.repeat(20_000)}`)
    const content = received(Array(NAMES).fill(address))
    const looks = vi.spyOn(URL.prototype, 'href', 'get')
    const writes = vi.spyOn(URL.prototype, 'toJSON')
    const parsed = DashboardContentSchema.safeParse(content)
    expect(parsed.error?.issues.map(({ message }) => message)).toEqual([
      `the dashboard is over ${String(DASHBOARD_BOUNDS.bytes)} bytes; its heaviest page is "pageaaaa"`,
    ])
    expect(writes).not.toHaveBeenCalled()
    // Once for the document and once to name its heaviest page.
    const enough = Math.ceil(DASHBOARD_BOUNDS.bytes / address.href.length)
    expect(looks.mock.calls.length).toBeLessThanOrEqual(2 * enough + 1)
  })
})
