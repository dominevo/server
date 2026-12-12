/**
 * The system-side mint of a live-view token (planning#971 slice B).
 *
 * Real `CredentialTokenService` on in-memory records: the row that is written is
 * what is asserted, not a fake's echo.
 *
 * Disarm: let `scopes` carry `talk: true`, or drop the liveUser check, and the
 * matching case below fails.
 */
import { shareViewGrantOf, makeInMemoryRecords } from '@dominevo/types'
import { checkShareViewAccess } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'
import { LIVE_VIEW_TOKEN_TTL_SEC, createLiveViewLinkProvider } from '../live-view-link.js'

const NOW = 1_800_000_000_000

async function setup(liveUsers: readonly string[]) {
  const world = makeInMemoryRecords('core-auth')
  await world.records.declare(coreAuthRecordKinds)
  const kind = world.records.kind(coreAuthRecordKinds['credential-tokens'])
  const tokens = new CredentialTokenService(
    { signCredentialToken: () => 'signed.jwt' },
    null,
    () => NOW,
  )
  tokens.bindKind(() => kind)
  const provider = createLiveViewLinkProvider({
    tokens,
    liveUser: async (id) => liveUsers.includes(id),
    now: () => NOW,
  })
  return { tokens, provider }
}

describe('live-view-link.mint', () => {
  it('writes one grid-view scope for one device, with control and no talk, expiring in 600 s', async () => {
    const { tokens, provider } = await setup(['u-alice'])
    const out = await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice' })
    expect(out).toEqual({
      status: 'ok',
      shareToken: 'signed.jwt',
      expiresAt: NOW + LIVE_VIEW_TOKEN_TTL_SEC * 1000,
    })
    const rows = await tokens.list('u-alice')
    expect(rows).toHaveLength(1)
    const row = rows[0]
    expect(row?.createdBy).toBe('live-view')
    expect(row?.expiresAt).toBe(NOW + 600_000)
    expect(row?.scopes).toHaveLength(1)
    const grant = shareViewGrantOf(row?.scopes ?? [])
    expect(grant).toEqual({ kind: 'grid-view', deviceIds: [12], control: true })
    expect(grant?.talk).toBeUndefined()
  })

  it('a minted token runs camera controls on its own camera only, and nothing else beyond watching', async () => {
    const { tokens, provider } = await setup(['u-alice'])
    await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice' })
    const grant = shareViewGrantOf((await tokens.list('u-alice'))[0]?.scopes ?? [])
    if (grant === null) throw new Error('no grant')
    expect(checkShareViewAccess(grant, 'cameraControls.list', { deviceId: 12 }).ok).toBe(true)
    expect(checkShareViewAccess(grant, 'cameraControls.run', { deviceId: 12 }).ok).toBe(true)
    expect(checkShareViewAccess(grant, 'cameraControls.run', { deviceId: 13 }).ok).toBe(false)
  })

  it('cuts the token to watching: talk-back methods and other devices are refused', async () => {
    const { tokens, provider } = await setup(['u-alice'])
    await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice' })
    const grant = shareViewGrantOf((await tokens.list('u-alice'))[0]?.scopes ?? [])
    if (grant === null) throw new Error('no grant')
    expect(checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 12 }).ok).toBe(false)
    expect(checkShareViewAccess(grant, 'webrtcSession.createSession', { deviceId: 13 }).ok).toBe(
      false,
    )
    expect(checkShareViewAccess(grant, 'webrtcSession.createSession', { deviceId: 12 }).ok).toBe(
      true,
    )
  })

  it('refuses an unknown or disabled subject and writes no row', async () => {
    const { tokens, provider } = await setup(['u-alice'])
    expect(await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-gone' })).toEqual({
      status: 'refused',
      reason: 'no-access',
    })
    expect(await tokens.list()).toHaveLength(0)
  })

  it('answers mint-failed when the token store throws', async () => {
    const { provider } = await setup(['u-alice'])
    const broken = createLiveViewLinkProvider({
      tokens: {
        mint: async () => {
          throw new Error('store down')
        },
      },
      liveUser: async () => true,
      now: () => NOW,
    })
    expect(await broken.mint({ cameraDeviceId: 1, subjectUserId: 'u-alice' })).toEqual({
      status: 'refused',
      reason: 'mint-failed',
    })
    void provider
  })
})
