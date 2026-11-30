import type { HubAddressBook } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createOwnOriginSnapshot, OWN_ORIGIN_MISS_REFRESH_MS } from '../own-origin-snapshot.js'

function bookWith(origins: readonly string[]): HubAddressBook {
  const none = { flagged: null, resolved: null, source: 'none' } as const
  return {
    rows: [],
    roles: {
      appConnections: { flagged: [], resolved: [], source: 'none' },
      notificationTaps: none,
      internal: none,
      publicEndpoint: none,
    },
    appLinkHub: null,
    listenerOrigins: [...origins],
  }
}

function setup(read: () => Promise<HubAddressBook | null>) {
  let clock = 1_000_000
  const warns: string[] = []
  let reads = 0
  const snapshot = createOwnOriginSnapshot({
    readBook: () => {
      reads += 1
      return read()
    },
    now: () => clock,
    logger: { warn: (message) => warns.push(message) },
  })
  return {
    snapshot,
    warns,
    reads: () => reads,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

describe('createOwnOriginSnapshot', () => {
  it('is empty until read, then holds every palette origin', async () => {
    const t = setup(async () => bookWith(['https://192.168.1.9:4443', 'https://hub.example.top']))
    expect(t.snapshot.origins()).toEqual([])
    await t.snapshot.refresh()
    expect(t.snapshot.origins()).toEqual(['https://192.168.1.9:4443', 'https://hub.example.top'])
  })

  it('keeps the last snapshot when a read fails or the cap is absent', async () => {
    let mode: 'ok' | 'fail' | 'absent' = 'ok'
    const t = setup(async () => {
      if (mode === 'fail') throw new Error('boom')
      return mode === 'absent' ? null : bookWith(['https://a.example'])
    })
    await t.snapshot.refresh()
    const before = t.snapshot.origins()
    mode = 'fail'
    await t.snapshot.refresh()
    mode = 'absent'
    await t.snapshot.refresh()
    expect(t.snapshot.origins()).toBe(before)
    expect(t.warns).toHaveLength(1)
  })

  it('keeps the same array reference when nothing changed', async () => {
    const t = setup(async () => bookWith(['https://a.example']))
    await t.snapshot.refresh()
    const first = t.snapshot.origins()
    await t.snapshot.refresh()
    expect(t.snapshot.origins()).toBe(first)
  })

  it('a miss refreshes in the background, at most once per interval', async () => {
    let origins = ['https://a.example']
    const t = setup(async () => bookWith(origins))
    t.snapshot.noteMiss()
    expect(t.snapshot.origins()).toEqual([])
    await t.snapshot.refresh()
    expect(t.snapshot.origins()).toEqual(['https://a.example'])
    expect(t.reads()).toBe(1)

    origins = ['https://b.example']
    t.snapshot.noteMiss()
    expect(t.reads()).toBe(1)
    t.advance(OWN_ORIGIN_MISS_REFRESH_MS)
    t.snapshot.noteMiss()
    await t.snapshot.refresh()
    expect(t.snapshot.origins()).toEqual(['https://b.example'])
    expect(t.reads()).toBe(2)
  })
})
