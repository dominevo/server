/**
 * The pending watch pairings (planning#1282): one-shot, five minutes, three live per user,
 * the grant never kept.
 *
 * Disarm checks:
 *   - keep the entry after `consume` → "a grant redeems once" fails;
 *   - drop the `expiresAt` test in `consume` → "an expired grant" fails;
 *   - drop the live-count test in `create` → "a fourth live grant" fails;
 *   - key the map by the raw grant → "keeps only a hash" fails.
 */
import { WATCH_PAIRING_MAX_LIVE, WATCH_PAIRING_TTL_MS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { WatchPairingStore } from '../watch/watch-pairing-store.js'

const T0 = 1_800_000_000_000

function setup() {
  const clock = { now: T0 }
  return { store: new WatchPairingStore(() => clock.now), clock }
}
const ASK = { userId: 'alice', phoneId: 7, installationId: 'inst-phone' }

describe('WatchPairingStore', () => {
  it('makes a dwp_ grant of 32 random bytes that ends five minutes on', () => {
    const { store } = setup()
    const made = store.create(ASK)
    expect(made?.grant).toMatch(/^dwp_[A-Za-z0-9_-]{43}$/)
    expect(made?.expiresAt).toBe(T0 + WATCH_PAIRING_TTL_MS)
    expect(store.create(ASK)?.grant).not.toBe(made?.grant)
  })

  it('a grant redeems once', () => {
    const { store } = setup()
    const made = store.create(ASK)
    if (made === null) throw new Error('expected a grant')
    expect(store.consume(made.grant)).toMatchObject({ userId: 'alice', phoneId: 7 })
    expect(store.consume(made.grant)).toBeNull()
  })

  it('an expired grant is refused and spent', () => {
    const { store, clock } = setup()
    const made = store.create(ASK)
    if (made === null) throw new Error('expected a grant')
    clock.now = T0 + WATCH_PAIRING_TTL_MS
    expect(store.consume(made.grant)).toBeNull()
  })

  it('refuses a fourth live grant, and an expired one frees its place', () => {
    const { store, clock } = setup()
    for (let i = 0; i < WATCH_PAIRING_MAX_LIVE; i += 1) expect(store.create(ASK)).not.toBeNull()
    expect(store.create(ASK)).toBeNull()
    expect(store.create({ ...ASK, userId: 'bob' })).not.toBeNull()
    clock.now = T0 + WATCH_PAIRING_TTL_MS + 1
    expect(store.create(ASK)).not.toBeNull()
  })

  it('cancel works for the maker only; cancelForPhone drops the phone grants', () => {
    const { store } = setup()
    const made = store.create(ASK)
    if (made === null) throw new Error('expected a grant')
    expect(store.cancel('mallory', made.pairingId)).toBe(false)
    expect(store.cancel('alice', made.pairingId)).toBe(true)
    expect(store.consume(made.grant)).toBeNull()
    const other = store.create(ASK)
    store.create({ ...ASK, phoneId: 8 })
    expect(store.cancelForPhone(7)).toBe(1)
    expect(store.consume(other?.grant ?? '')).toBeNull()
  })

  it('keeps only a hash of the grant', () => {
    const { store } = setup()
    const made = store.create(ASK)
    const keys = Reflect.get(store, 'byHash')
    if (!(keys instanceof Map)) throw new Error('expected the map')
    expect([...keys.keys()].every((key) => typeof key === 'string' && !key.includes('dwp_'))).toBe(
      true,
    )
    expect(JSON.stringify([...keys.entries()])).not.toContain(made?.grant ?? 'missing')
  })
})
