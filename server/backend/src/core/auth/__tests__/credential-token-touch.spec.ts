/**
 * A use stamp (`applyUsage`, the usage recorder's sink) must never undo a
 * revoke or an expiry move (security review 2026-10-21, MEDIUM), and the
 * verify read (`lookupLive`) writes nothing.
 *
 * The race is made deterministic: the first write after `hold()` is parked
 * until `release()`, so the revoke provably lands between the stamp's read
 * and its write.
 *
 * Disarm: make `applyUsage` write `kind.put({ id, data: { ...row.data, … } })`
 * → both race rows below come back live.
 */
import { makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { CredentialTokenService } from '../credential-token.service.js'
import { coreAuthRecordKinds } from '../record-kinds.js'

const DAY_MS = 86_400_000

async function setup() {
  const world = makeInMemoryRecords('core-auth')
  await world.records.declare(coreAuthRecordKinds)
  const real = world.records.kind(coreAuthRecordKinds['credential-tokens'])
  let armed = false
  let parked: (() => void) | null = null
  const parkedDone: Promise<unknown>[] = []
  /** The same kind, with the first write after `hold()` parked until `release()`. */
  const kind = new Proxy(real, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver)
      if ((prop !== 'put' && prop !== 'patch') || typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (!armed) return Reflect.apply(value, target, args)
        armed = false
        const done = new Promise((resolve, reject) => {
          parked = () => {
            Promise.resolve(Reflect.apply(value, target, args)).then(resolve, reject)
          }
        })
        parkedDone.push(done)
        return done
      }
    },
  })
  let lastJti = ''
  const tokens = new CredentialTokenService({
    signCredentialToken: (claims) => {
      lastJti = claims.jti
      return 'signed'
    },
  })
  tokens.bindKind(() => kind)
  const hold = () => {
    armed = true
  }
  const release = async () => {
    parked?.()
    await Promise.allSettled(parkedDone)
  }
  const mint = async () => {
    const minted = await tokens.mint({
      subjectId: 'u-alice',
      createdBy: 'u-alice',
      label: 'ci',
      scopes: ['*'],
      expiresAt: Date.now() + DAY_MS,
    })
    return { id: minted.record.id, jti: lastJti }
  }
  return { tokens, hold, release, mint }
}

const STAMP = {
  lastUsedAt: 5_000,
  lastUsedFrom: '192.0.2.4',
  lastUsedClient: 'curl/8',
  useCount: 3,
}
const settle = () => new Promise((r) => setTimeout(r, 0))

describe('a use stamp writes the usage fields only', () => {
  it('SECURITY: a revoke that lands between the stamp’s read and its write stays revoked', async () => {
    const h = await setup()
    const { id, jti } = await h.mint()
    h.hold()
    const stamping = h.tokens.applyUsage(id, STAMP)
    await settle()
    expect(await h.tokens.revoke(id)).toBe(true)
    await h.release()
    await stamping
    expect((await h.tokens.get(id))?.revokedAt).not.toBeNull()
    expect(await h.tokens.lookupLive(jti)).toBeNull()
  })

  it('SECURITY: an expiry move that lands between them stays moved', async () => {
    const h = await setup()
    const { id } = await h.mint()
    const shortly = Date.now() + 60_000
    h.hold()
    const stamping = h.tokens.applyUsage(id, STAMP)
    await settle()
    await h.tokens.setExpiry(id, shortly)
    await h.release()
    await stamping
    expect((await h.tokens.get(id))?.expiresAt).toBe(shortly)
  })

  it('records the use: time, address, client, and adds to the count', async () => {
    const h = await setup()
    const { id } = await h.mint()
    await h.tokens.applyUsage(id, STAMP)
    await h.tokens.applyUsage(id, { ...STAMP, lastUsedAt: 9_000, useCount: 2 })
    expect(await h.tokens.get(id)).toMatchObject({
      lastUsedAt: 9_000,
      lastUsedFrom: '192.0.2.4',
      lastUsedClient: 'curl/8',
      useCount: 5,
    })
  })

  it('a verify read writes nothing: a token never used stays never used', async () => {
    const h = await setup()
    const { id, jti } = await h.mint()
    expect(await h.tokens.lookupLive(jti)).not.toBeNull()
    await settle()
    expect(await h.tokens.get(id)).toMatchObject({ lastUsedAt: null, useCount: 0 })
  })
})
