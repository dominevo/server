/**
 * The device credential of a phone's native extensions (planning#1285, D895).
 *
 * The REAL `CredentialTokenService` on in-memory records, the REAL provider and the REAL
 * verifier: what is asserted is the row that is written, the principal it verifies to, and the
 * reason a dead token is refused with.
 *
 * Disarm checks:
 *   - drop the caller stamp check in `requirePersonalDevices` → "refuses any other caller" fails;
 *   - write no `deviceBinding` → the principal carries none and `revokeDeviceTokens` revokes 0;
 *   - skip `supersede` at a rotation → the old token reads `expired`/live, never `rotated`;
 *   - build the scopes without `intersectScopes` for a person → the person's token keeps
 *     `snapshot` and `pipeline-analytics` it does not hold.
 */
import {
  DEVICE_EXTENSION_SCOPE,
  type GrantItem,
  type IScopedLogger,
  type UserScope,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { authorizeAddonBearer } from '../addon-route-auth.js'
import {
  DEVICE_TOKEN_ROTATION_GRACE_MS,
  DEVICE_EXTENSION_GRANTS,
  DEVICE_TOKEN_TTL_MS,
  type DeviceOwnerFacts,
} from '../device-credential.js'
import { T0, credentialWorld as setup } from './device-credential-world.js'
import { installPolicy, removePolicy } from '../../__tests__/feature-policy-fixture.js'

const STAMP = { callerAddonId: 'provider-personal-devices' }
/** The hub stamps the calling addon on the input; a spread keeps the stamp out of the input type. */
function stamped<T extends object>(callerAddonId: string, input: T): T {
  return { ...input, callerAddonId }
}
const DEVICE = 31

const ADMIN: DeviceOwnerFacts = { isAdmin: true, scopes: [] }
const PERSON_WITH_CONTROLS: DeviceOwnerFacts = {
  isAdmin: false,
  scopes: [
    { type: 'capability', target: 'camera-controls', access: ['view', 'create'] },
  ] satisfies UserScope[],
}

describe('mintDeviceToken', () => {
  it('writes a token for the owner bound to the device, with the extension scope and no admin', async () => {
    const { tokens, provider } = await setup({ alice: ADMIN })
    const out = await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'alice' })
    expect(out.status).toBe('ok')
    const [row] = await tokens.list('alice')
    expect(row).toMatchObject({
      subjectId: 'alice',
      label: `push device ${DEVICE}`,
      deviceBinding: DEVICE,
      expiresAt: T0 + DEVICE_TOKEN_TTL_MS,
    })
    expect(row?.scopes).toContainEqual(DEVICE_EXTENSION_SCOPE)
    expect(row?.scopes).not.toContain('*')
  })

  it("cuts a person's grants to what the person holds", async () => {
    const { tokens, provider } = await setup({ bob: PERSON_WITH_CONTROLS })
    await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'bob' })
    const [row] = await tokens.list('bob')
    const targets = (row?.scopes ?? []).flatMap((s) =>
      s !== '*' && s.type === 'capability' ? [s.target] : [],
    )
    expect(targets).toEqual(['camera-controls'])
    expect(row?.scopes).toContainEqual(DEVICE_EXTENSION_SCOPE)
  })

  it('carries the device-tiles grant to a person that holds it, and only that', async () => {
    const { tokens, provider } = await setup({
      carol: {
        isAdmin: false,
        scopes: [
          { type: 'capability', target: 'device-tiles', access: ['view', 'create'] },
        ] satisfies UserScope[],
      },
    })
    await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'carol' })
    const [row] = await tokens.list('carol')
    const targets = (row?.scopes ?? []).flatMap((s) =>
      s !== '*' && s.type === 'capability' ? [s.target] : [],
    )
    expect(targets).toEqual(['device-tiles'])
  })

  it("a watch credential carries the watch's own grants, bound to the watch, with the owner's live reach (planning#1282)", async () => {
    const { tokens, provider, verifier } = await setup({ alice: ADMIN })
    const out = await provider.mintDeviceToken({
      ...STAMP,
      deviceId: 77,
      ownerUserId: 'alice',
      surface: 'watch',
    })
    if (out.status !== 'ok') throw new Error('expected a token')
    const [row] = await tokens.list('alice')
    expect(row).toMatchObject({ label: 'watch device 77', deviceBinding: 77 })
    const grants = (row?.scopes ?? []).flatMap((s) =>
      s !== '*' && s.type === 'capability' ? [`${s.target}:${s.access.join('+')}`] : [],
    )
    expect(grants.sort()).toEqual([
      'device-tiles:view+create',
      'intercom:create',
      'notification-own-history:view',
      'personal-device-self:view+create',
      'weather-forecast:view',
      'webrtc-session:create',
    ])
    expect(row?.scopes).toContainEqual(DEVICE_EXTENSION_SCOPE)
    const principal = await verifier.verify(out.token, {})
    expect(principal).toMatchObject({ deviceBinding: 77, liveViewOwner: { isAdmin: true } })
  })

  it('the minted watch token opens the planes that declare deviceExtension and no other (media routes)', async () => {
    const { provider, verifier } = await setup({ alice: ADMIN })
    const out = await provider.mintDeviceToken({
      ...STAMP,
      deviceId: 77,
      ownerUserId: 'alice',
      surface: 'watch',
    })
    if (out.status !== 'ok') throw new Error('expected a token')
    const target = {
      addonId: 'addon-post-analysis',
      method: 'GET',
      access: 'viewer' as const,
      share: [],
    }
    const logger = { warn: () => {} }
    const declared = await authorizeAddonBearer({
      bearer: out.token,
      verifier,
      target: { ...target, deviceExtension: true },
      logger,
    })
    expect(declared.ok && declared.principal.deviceBinding).toBe(77)
    expect(
      await authorizeAddonBearer({ bearer: out.token, verifier, target, logger }),
    ).toMatchObject({ ok: false, status: 401, reason: 'scope' })
  })

  it("a person's watch credential is cut to what the person holds", async () => {
    const { tokens, provider } = await setup({ bob: PERSON_WITH_CONTROLS })
    await provider.mintDeviceToken({
      ...STAMP,
      deviceId: 77,
      ownerUserId: 'bob',
      surface: 'watch',
    })
    const [row] = await tokens.list('bob')
    const targets = (row?.scopes ?? []).flatMap((s) =>
      s !== '*' && s.type === 'capability' ? [s.target] : [],
    )
    expect(targets).toEqual([])
  })

  it("a person's phone and watch credentials both carry the own-history read, and no other notification-rules method (planning#1344)", async () => {
    await installPolicy()
    try {
      const PERSON: DeviceOwnerFacts = {
        isAdmin: false,
        scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }] }] satisfies UserScope[],
      }
      const { tokens, provider } = await setup({ dana: PERSON })
      for (const [deviceId, surface] of [
        [78, 'phone'],
        [79, 'watch'],
      ] as const) {
        await provider.mintDeviceToken({ ...STAMP, deviceId, ownerUserId: 'dana', surface })
      }
      const rows = await tokens.list('dana')
      expect(rows).toHaveLength(2)
      for (const row of rows) {
        const grants = (row.scopes ?? []).flatMap((s) =>
          s !== '*' && s.type === 'capability' ? [`${s.target}:${s.access.join('+')}`] : [],
        )
        expect(grants).toContain('notification-own-history:view')
        expect(grants.some((g) => g.startsWith('notification-rules'))).toBe(false)
      }
    } finally {
      await removePolicy()
    }
  })

  it('phone and watch credentials read the forecast for an owner who holds weather.view, and never save a place (planning#1660)', async () => {
    await installPolicy()
    try {
      const person = (...extra: GrantItem[]): DeviceOwnerFacts => ({
        isAdmin: false,
        scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }, ...extra] }],
      })
      const { tokens, provider } = await setup({
        nina: person(),
        otto: person({ kind: 'feature', featureId: 'weather.view', effect: 'revoke' }),
      })
      const weatherOf = async (owner: string, deviceId: number, surface: 'phone' | 'watch') => {
        await provider.mintDeviceToken({ ...STAMP, deviceId, ownerUserId: owner, surface })
        const row = (await tokens.list(owner)).find((r) => r.deviceBinding === deviceId)
        return (row?.scopes ?? []).flatMap((s) =>
          s !== '*' && s.type === 'capability' && s.target.startsWith('weather') ? [s] : [],
        )
      }
      const read = [{ type: 'capability', target: 'weather-forecast', access: ['view'] }]
      expect(await weatherOf('nina', 91, 'phone')).toEqual(read)
      expect(await weatherOf('nina', 92, 'watch')).toEqual(read)
      expect(await weatherOf('otto', 93, 'phone')).toEqual([])
    } finally {
      await removePolicy()
    }
  })

  it("a phone credential carries the calendars read for an owner who holds calendars.view (a viewer default) and not for one revoked it (planning#1364)", async () => {
    await installPolicy()
    try {
      const withFeature: DeviceOwnerFacts = {
        isAdmin: false,
        scopes: [
          {
            type: 'grants',
            items: [
              { kind: 'all-devices' },
              { kind: 'feature', featureId: 'calendars.view', effect: 'grant' },
            ],
          },
        ] satisfies UserScope[],
      }
      // calendars.view is a viewer default: a plain person holds it, only an explicit revoke removes it.
      const plain: DeviceOwnerFacts = {
        isAdmin: false,
        scopes: [{ type: 'grants', items: [{ kind: 'all-devices' }] }] satisfies UserScope[],
      }
      const without: DeviceOwnerFacts = {
        isAdmin: false,
        scopes: [
          { type: 'grants', items: [{ kind: 'all-devices' }, { kind: 'feature', featureId: 'calendars.view', effect: 'revoke' }] },
        ] satisfies UserScope[],
      }
      const { tokens, provider } = await setup({
        erin: withFeature,
        finn: without,
        pam: plain,
        root: ADMIN,
      })
      for (const [deviceId, owner] of [
        [81, 'erin'],
        [82, 'finn'],
        [83, 'root'],
        [85, 'pam'],
      ] as const) {
        await provider.mintDeviceToken({ ...STAMP, deviceId, ownerUserId: owner })
      }
      const grantsOf = async (owner: string): Promise<string[]> => {
        const [row] = await tokens.list(owner)
        return (row?.scopes ?? []).flatMap((s) =>
          s !== '*' && s.type === 'capability' ? [`${s.target}:${s.access.join('+')}`] : [],
        )
      }
      expect(await grantsOf('erin')).toContain('calendars-read:view')
      expect(await grantsOf('finn')).not.toContain('calendars-read:view')
      expect(await grantsOf('root')).toContain('calendars-read:view')
      expect(await grantsOf('pam')).toContain('calendars-read:view')
      // Only the read: never the aggregator's own (admin) methods.
      expect((await grantsOf('erin')).some((g) => g.startsWith('calendars:'))).toBe(false)
    } finally {
      await removePolicy()
    }
  })

  it('revoking calendars.view from the owner refuses the calendars read on the next verify, no rotation needed (planning#1364)', async () => {
    await installPolicy()
    try {
      const owner: DeviceOwnerFacts = {
        isAdmin: false,
        scopes: [
          {
            type: 'grants',
            items: [
              { kind: 'all-devices' },
              { kind: 'feature', featureId: 'calendars.view', effect: 'grant' },
            ],
          },
        ] satisfies UserScope[],
      }
      const owners: Record<string, DeviceOwnerFacts | null> = { gus: owner }
      const { provider, verifier, clock } = await setup(owners)
      const minted = await provider.mintDeviceToken({ ...STAMP, deviceId: 84, ownerUserId: 'gus' })
      if (minted.status !== 'ok') throw new Error('expected a token')
      const reads = async (): Promise<boolean> =>
        ((await verifier.verify(minted.token))?.scopes ?? []).some(
          (s) => s !== '*' && s.type === 'capability' && s.target === 'calendars-read',
        )
      expect(await reads()).toBe(true)
      owners['gus'] = {
        isAdmin: false,
        scopes: [
          { type: 'grants', items: [{ kind: 'all-devices' }, { kind: 'feature', featureId: 'calendars.view', effect: 'revoke' }] },
        ] satisfies UserScope[],
      }
      clock.now += 31_000
      expect(await reads()).toBe(false)
    } finally {
      await removePolicy()
    }
  })

  it('refuses any other caller, and an owner that is not an enabled user', async () => {
    const { provider } = await setup({ alice: ADMIN })
    await expect(
      provider.mintDeviceToken({ deviceId: DEVICE, ownerUserId: 'alice' }),
    ).rejects.toThrow(/not allowed/)
    await expect(
      provider.mintDeviceToken(
        stamped('provider-reolink', { deviceId: DEVICE, ownerUserId: 'alice' }),
      ),
    ).rejects.toThrow(/not allowed/)
    expect(
      await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'ghost' }),
    ).toEqual({ status: 'refused', reason: 'no-access' })
  })

  it('keeps the live token while it has half its life, then rotates and says `rotated` for the old one', async () => {
    const { provider, verifier, clock } = await setup({ alice: ADMIN })
    const first = await provider.mintDeviceToken({
      ...STAMP,
      deviceId: DEVICE,
      ownerUserId: 'alice',
    })
    if (first.status !== 'ok') throw new Error('expected a token')
    clock.now = T0 + DEVICE_TOKEN_TTL_MS / 4
    expect(
      await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'alice' }),
    ).toEqual({ status: 'fresh', expiresAt: T0 + DEVICE_TOKEN_TTL_MS })
    clock.now = T0 + DEVICE_TOKEN_TTL_MS * 0.6
    const second = await provider.mintDeviceToken({
      ...STAMP,
      deviceId: DEVICE,
      ownerUserId: 'alice',
    })
    if (second.status !== 'ok') throw new Error('expected a rotated token')
    // Inside the grace the old one still works; the verifier names it `rotated` once it is dead.
    expect((await verifier.verify(first.token))?.deviceBinding).toBe(DEVICE)
    clock.now += DEVICE_TOKEN_ROTATION_GRACE_MS + 1
    expect(await verifier.verify(first.token)).toBeNull()
    expect(await verifier.refusalOf(first.token)).toBe('rotated')
    expect((await verifier.verify(second.token))?.deviceBinding).toBe(DEVICE)
  })

  describe('a credential minted before a grant joined the list (planning#1364)', () => {
    /** A live row as an older build wrote it: today's grants minus `calendars-read`. */
    async function mintOld(tokens: Awaited<ReturnType<typeof setup>>['tokens'], owner: string) {
      await tokens.mint({
        subjectId: owner,
        createdBy: 'device-credential',
        label: `push device ${DEVICE}`,
        scopes: [
          DEVICE_EXTENSION_SCOPE,
          ...DEVICE_EXTENSION_GRANTS.filter((g) => g.type !== 'capability' || g.target !== 'calendars-read'),
        ],
        expiresAt: T0 + DEVICE_TOKEN_TTL_MS,
        deviceBinding: DEVICE,
      })
    }
    const targetsOf = (scopes: readonly unknown[] | undefined) =>
      (scopes ?? []).flatMap((s) =>
        typeof s === 'object' && s !== null && 'target' in s ? [String(s.target)] : [],
      )

    it('re-mints on the next registration, though most of its life is left', async () => {
      const { tokens, provider } = await setup({ alice: ADMIN })
      await mintOld(tokens, 'alice')
      const out = await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'alice' })
      expect(out.status).toBe('ok')
      const live = (await tokens.list('alice')).filter((r) => r.supersededBy === null)
      expect(live).toHaveLength(1)
      expect(targetsOf(live[0]?.scopes)).toContain('calendars-read')
    })

    it('does not re-mint a credential that is already current', async () => {
      const { provider } = await setup({ alice: ADMIN })
      const first = await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'alice' })
      expect(first.status).toBe('ok')
      expect(
        (await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'alice' })).status,
      ).toBe('fresh')
    })

    it('does not re-mint every time for an owner who lacks a grant', async () => {
      const { provider } = await setup({ bob: PERSON_WITH_CONTROLS })
      expect(
        (await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'bob' })).status,
      ).toBe('ok')
      expect(
        (await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'bob' })).status,
      ).toBe('fresh')
    })
  })

  it('force mints even when the live token is fresh (a reinstall)', async () => {
    const { provider } = await setup({ alice: ADMIN })
    await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'alice' })
    const again = await provider.mintDeviceToken({
      ...STAMP,
      deviceId: DEVICE,
      ownerUserId: 'alice',
      force: true,
    })
    expect(again.status).toBe('ok')
  })
})

describe('the verifier and a device credential', () => {
  it('puts the binding on the principal and names why a dead token is dead', async () => {
    const { provider, verifier, clock } = await setup({ alice: ADMIN })
    const minted = await provider.mintDeviceToken({
      ...STAMP,
      deviceId: DEVICE,
      ownerUserId: 'alice',
    })
    if (minted.status !== 'ok') throw new Error('expected a token')
    const principal = await verifier.verify(minted.token)
    expect(principal).toMatchObject({
      subjectId: 'alice',
      deviceBinding: DEVICE,
      interactive: false,
    })
    expect(await verifier.refusalOf(minted.token)).toBeNull()

    await provider.revokeDeviceTokens({ ...STAMP, deviceId: DEVICE })
    expect(await verifier.verify(minted.token)).toBeNull()
    expect(await verifier.refusalOf(minted.token)).toBe('revoked')

    const next = await provider.mintDeviceToken({
      ...STAMP,
      deviceId: DEVICE,
      ownerUserId: 'alice',
    })
    if (next.status !== 'ok') throw new Error('expected a token')
    clock.now = T0 + DEVICE_TOKEN_TTL_MS + 1
    expect(await verifier.verify(next.token)).toBeNull()
    expect(await verifier.refusalOf(next.token)).toBe('expired')
    expect(await verifier.refusalOf('jwt:unknown-jti-that-was-never-minted:alice')).toBeNull()
  })

  it('keeps the extension scope for a person subject at every verify', async () => {
    const { provider, verifier } = await setup({ bob: PERSON_WITH_CONTROLS })
    const minted = await provider.mintDeviceToken({
      ...STAMP,
      deviceId: DEVICE,
      ownerUserId: 'bob',
    })
    if (minted.status !== 'ok') throw new Error('expected a token')
    const principal = await verifier.verify(minted.token)
    expect(principal?.scopes).toContainEqual(DEVICE_EXTENSION_SCOPE)
  })
})

describe('revokeDeviceTokens', () => {
  it('revokes only the tokens bound to that device, and only for the personal devices addon', async () => {
    const { tokens, provider } = await setup({ alice: ADMIN })
    await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'alice' })
    await provider.mintDeviceToken({ ...STAMP, deviceId: 32, ownerUserId: 'alice' })
    await expect(provider.revokeDeviceTokens({ deviceId: DEVICE })).rejects.toThrow(/not allowed/)
    expect(await provider.revokeDeviceTokens({ ...STAMP, deviceId: DEVICE })).toEqual({
      revoked: 1,
    })
    const live = (await tokens.list('alice')).filter((t) => t.revokedAt === null)
    expect(live.map((t) => t.deviceBinding)).toEqual([32])
  })

  it('says a revocation that revoked something; one that found nothing is debug', async () => {
    const said: Array<{ level: string; message: string; opts: unknown }> = []
    const at = (level: string) => (message: string, opts?: unknown) => {
      said.push({ level, message, opts })
    }
    const logger: IScopedLogger = {
      debug: at('debug'),
      info: at('info'),
      warn: at('warn'),
      error: at('error'),
      child: () => logger,
      withTags: () => logger,
    }
    const { provider } = await setup({ alice: ADMIN }, logger)
    await provider.mintDeviceToken({ ...STAMP, deviceId: DEVICE, ownerUserId: 'alice' })
    await provider.revokeDeviceTokens({ ...STAMP, deviceId: DEVICE })
    // The removal reconcile asks again for every deleted device, at each start and every six
    // hours: nothing is left to revoke, and nothing is news.
    for (let i = 0; i < 5; i += 1) await provider.revokeDeviceTokens({ ...STAMP, deviceId: DEVICE })
    await provider.revokeDeviceTokens({ ...STAMP, deviceId: 999 })

    const revoked = said.filter((line) => line.message.startsWith('device credentials revoked'))
    expect(revoked.map((line) => line.level)).toEqual(['info'])
    expect(revoked[0]?.opts).toEqual({ tags: { deviceId: DEVICE }, meta: { revoked: 1 } })
    const nothing = said.filter((line) => line.message === 'device credentials: none to revoke')
    expect(nothing.map((line) => line.level)).toEqual(Array<string>(6).fill('debug'))
    expect(nothing.at(-1)?.opts).toEqual({ tags: { deviceId: 999 } })
  })
})
