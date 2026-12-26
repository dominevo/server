/**
 * The boot pass over stored device credentials (planning#1544, D1240), on the real token service,
 * mint and verifier.
 *
 * Disarm checks: drop a condition of `isLiveDeviceCredential` or of `rescopeDeviceToken`, the
 * disabled test, the `null` users branch, the `deferred` return or the per-row catch, and the
 * case that names it fails.
 */
import type { CredentialScope, IScopedLogger, UserScope } from '@dominevo/types'
import { ADMIN_SCOPE, DEVICE_EXTENSION_SCOPE } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import {
  DEVICE_TOKEN_CREATOR,
  DEVICE_TOKEN_TTL_MS,
  deviceCredentialScopes,
  type DeviceOwnerFacts,
} from '../device-credential.js'
import {
  armDeviceCredentialRescope,
  decidableFeatures,
  rescopeDeviceCredentials,
  type DeviceCredentialRescopeDeps,
  type DeviceCredentialRescopeOutcome,
  type RescopeUser,
} from '../device-credential-rescope.js'
import { T0, credentialWorld } from './device-credential-world.js'

const PERSON: DeviceOwnerFacts = {
  isAdmin: false,
  scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }] }] satisfies UserScope[],
}
const ADMIN: DeviceOwnerFacts = { isAdmin: true, scopes: [] }
/** What the broken build stored: no `device-tiles`. */
const SHORT: readonly CredentialScope[] = [DEVICE_EXTENSION_SCOPE]
const scopesNow = deviceCredentialScopes

beforeEach(async () => {
  await installPolicy()
})
afterEach(removePolicy)

function recorder() {
  const lines: { level: string; message: string; extra: unknown }[] = []
  const at = (level: string) => (message: string, extra?: unknown) => {
    lines.push({ level, message, extra })
  }
  const logger: IScopedLogger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => logger,
    withTags: () => logger,
  }
  return { logger, lines }
}

async function setup(owners: Record<string, DeviceOwnerFacts | null>) {
  const world = await credentialWorld(owners)
  const { logger, lines } = recorder()
  const mint = (
    subjectId: string,
    deviceId: number,
    over: Partial<Parameters<CredentialTokenService['mint']>[0]> = {},
  ) =>
    world.tokens.mint({
      subjectId,
      createdBy: DEVICE_TOKEN_CREATOR,
      label: `watch device ${deviceId}`,
      scopes: SHORT,
      expiresAt: T0 + DEVICE_TOKEN_TTL_MS,
      deviceBinding: deviceId,
      ...over,
    })
  const run = (over: Partial<DeviceCredentialRescopeDeps> = {}) =>
    rescopeDeviceCredentials({
      tokens: world.tokens,
      users: async () =>
        Object.entries(owners).flatMap(([id, facts]) => (facts === null ? [] : [{ id, ...facts }])),
      features: decidableFeatures,
      logger,
      now: () => world.clock.now,
      ...over,
    })
  const row = async (deviceId: number) =>
    (await world.tokens.list()).find((r) => r.deviceBinding === deviceId)
  return { ...world, mint, run, row, lines }
}

describe('rescopeDeviceCredentials', () => {
  it('gives a stored watch credential what a mint writes now, and the same token works at once', async () => {
    const w = await setup({ alice: PERSON })
    const minted = await w.mint('alice', 77)
    const before = await w.row(77)
    const tiles = async () =>
      ((await w.verifier.verify(minted.token))?.scopes ?? []).some(
        (s) => s !== ADMIN_SCOPE && s.type === 'capability' && s.target === 'device-tiles',
      )
    expect(await tiles()).toBe(false)
    expect(await w.run()).toMatchObject({ complete: true, rewritten: 1 })
    // No clock step: the verifier keeps no copy of the row.
    expect(await tiles()).toBe(true)
    expect(await w.row(77)).toEqual({
      ...before,
      scopes: scopesNow(PERSON, 'watch'),
      lastUsedAt: null,
    })
  })

  it('rewrites a phone credential to the phone list, and narrows as well as widens', async () => {
    const w = await setup({ alice: PERSON, root: ADMIN })
    await w.mint('alice', 31, { label: 'push device 31' })
    await w.mint('alice', 32, { scopes: scopesNow(ADMIN, 'watch') })
    await w.mint('root', 33)
    expect(await w.run()).toMatchObject({ rewritten: 3 })
    expect((await w.row(31))?.scopes).toEqual(scopesNow(PERSON, 'phone'))
    expect((await w.row(32))?.scopes).toEqual(scopesNow(PERSON, 'watch'))
    expect((await w.row(33))?.scopes).toEqual(scopesNow(ADMIN, 'watch'))
  })

  it('is idempotent, and logs one summary line per pass', async () => {
    const w = await setup({ alice: PERSON })
    await w.mint('alice', 77)
    await w.run()
    const patch = vi.spyOn(w.tokens, 'rescopeDeviceToken')
    expect(await w.run()).toMatchObject({ rewritten: 0, unchanged: 1 })
    expect(patch).not.toHaveBeenCalled()
    expect(w.lines.map((l) => l.level)).toEqual(['info', 'info'])
  })

  it('leaves revoked, expired and superseded rows, and tokens that are no device credential', async () => {
    const w = await setup({ alice: PERSON })
    const revoked = await w.mint('alice', 1)
    await w.tokens.revoke(revoked.record.id)
    await w.mint('alice', 2, { expiresAt: T0 + 10 })
    const old = await w.mint('alice', 3)
    await w.tokens.supersede(old.record.id, 'next', T0 + 60_000)
    await w.mint('alice', 4, { createdBy: 'alice' })
    await w.mint('alice', 5, { label: 'my own label' })
    w.clock.now = T0 + 11
    expect(await w.run()).toMatchObject({ rewritten: 0, skipped: 1 })
    for (const row of await w.tokens.list()) expect(row.scopes).toEqual(SHORT)
  })

  it('leaves the row of a missing or disabled owner, or of one whose grants do not all read', async () => {
    const w = await setup({ alice: PERSON })
    for (const [i, who] of ['ghost', 'off', 'odd'].entries()) await w.mint(who, 10 + i)
    const users: readonly RescopeUser[] = [
      { id: 'off', ...PERSON, disabled: true },
      { id: 'odd', isAdmin: false, scopes: [...PERSON.scopes, JSON.parse('{"type":"gone"}')] },
    ]
    expect(await w.run({ users: async () => users })).toMatchObject({ rewritten: 0, skipped: 3 })
    for (const row of await w.tokens.list()) expect(row.scopes).toEqual(SHORT)
  })

  it.each([
    ['the users read fails', { users: () => Promise.reject(new Error('down')) }],
    ['there is no user directory', { users: async () => null }],
    ['the feature read fails', { features: () => Promise.reject(new Error('down')) }],
  ])('writes nothing when %s', async (_what, over) => {
    const w = await setup({ alice: PERSON })
    await w.mint('alice', 77)
    expect(await w.run(over)).toMatchObject({ complete: false, rewritten: 0 })
    expect((await w.row(77))?.scopes).toEqual(SHORT)
  })

  it('an unbound token store is not "no rows"', async () => {
    const w = await setup({ alice: PERSON })
    const unbound = new CredentialTokenService({ signCredentialToken: () => 'x' })
    expect((await w.run({ tokens: unbound })).complete).toBe(false)
  })

  it('without a feature policy the phone and watch rows wait: both carry a grant a feature decides', async () => {
    removePolicy()
    const w = await setup({ alice: PERSON })
    const phone = deviceCredentialScopes(ADMIN, 'phone')
    await w.mint('alice', 31, { label: 'push device 31', scopes: phone })
    await w.mint('alice', 77)
    expect(await w.run()).toMatchObject({ complete: false, rewritten: 0, deferred: 2 })
    // Each row left alone is named with its device, never only counted.
    expect(w.lines.filter((l) => l.level === 'debug')).toEqual(
      [31, 77].map(() =>
        expect.objectContaining({
          message: expect.stringContaining('not in the policy yet'),
          extra: expect.objectContaining({ tags: { deviceId: expect.any(Number) } }),
        }),
      ),
    )
    expect((await w.row(31))?.scopes).toEqual(phone)
    await installPolicy()
    expect(await w.run()).toMatchObject({ complete: true, rewritten: 2, unchanged: 0 })
    expect((await w.row(31))?.scopes).toEqual(scopesNow(PERSON, 'phone'))
    expect((await w.row(77))?.scopes).toEqual(scopesNow(PERSON, 'watch'))
  })

  it('a row that fails is logged with its device and the others are rewritten', async () => {
    const w = await setup({ alice: PERSON })
    const bad = await w.mint('alice', 1)
    await w.mint('alice', 2)
    const real = w.tokens.rescopeDeviceToken.bind(w.tokens)
    vi.spyOn(w.tokens, 'rescopeDeviceToken').mockImplementation(async (id, scopes) => {
      if (id === bad.record.id) throw new Error('disk')
      return real(id, scopes)
    })
    expect(await w.run()).toMatchObject({ complete: false, rewritten: 1, failed: 1 })
    const warn = w.lines.find((l) => l.level === 'warn')
    expect(warn?.extra).toMatchObject({ tags: { deviceId: 1 }, meta: { error: 'disk' } })
  })
})

it('rescopeDeviceToken refuses a row that died since it was listed', async () => {
  const w = await setup({ alice: PERSON })
  const minted = await w.mint('alice', 1)
  await w.tokens.revoke(minted.record.id)
  expect(await w.tokens.rescopeDeviceToken(minted.record.id, [])).toBe(false)
  expect((await w.row(1))?.scopes).toEqual(SHORT)
})

describe('armDeviceCredentialRescope', () => {
  const outcome = (complete: boolean): DeviceCredentialRescopeOutcome => ({
    complete,
    rewritten: 0,
    unchanged: 0,
    skipped: 0,
    deferred: 0,
    failed: 0,
  })

  it('runs again at each signal until a pass completes, then unsubscribes', async () => {
    const answers = [outcome(false), outcome(false), outcome(true)]
    const pass = vi.fn(async () => answers.shift() ?? outcome(true))
    let retry: () => void = () => undefined
    const stop = vi.fn()
    await armDeviceCredentialRescope({
      pass,
      onRetry: (cb) => {
        retry = cb
        return stop
      },
    })
    expect(pass).toHaveBeenCalledTimes(1)
    retry()
    await vi.waitFor(() => expect(pass).toHaveBeenCalledTimes(2))
    expect(stop).not.toHaveBeenCalled()
    retry()
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1))
    retry()
    expect(pass).toHaveBeenCalledTimes(3)
  })

  it('a signal during a pass runs it once more, and a pass that throws is retried', async () => {
    let retry: () => void = () => undefined
    const pass = vi.fn(async () => {
      if (pass.mock.calls.length === 1) {
        retry()
        throw new Error('down')
      }
      return outcome(true)
    })
    await armDeviceCredentialRescope({
      pass,
      onRetry: (cb) => {
        retry = cb
        return () => undefined
      },
    })
    expect(pass).toHaveBeenCalledTimes(2)
  })
})

it('onBound calls back when the token store is bound', async () => {
  const tokens = new CredentialTokenService({ signCredentialToken: () => 'x' })
  const heard = vi.fn()
  const off = tokens.onBound(heard)
  tokens.bindKind(() => null)
  off()
  tokens.bindKind(() => null)
  expect(heard).toHaveBeenCalledTimes(1)
})
