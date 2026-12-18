/**
 * The system-side mint of a live-view token (planning#971 slice B).
 *
 * Real `CredentialTokenService` on in-memory records: the row that is written is
 * what is asserted, not a fake's echo.
 *
 * Disarm: let `scopes` carry `talk: true`, or drop the liveUser check, and the
 * matching case below fails.
 */
import { shareViewGrantOf, makeInMemoryRecords, type IScopedLogger } from '@dominevo/types'
import { checkShareViewAccess } from '@dominevo/server/system'
import { describe, expect, it } from 'vitest'
import { CredentialTokenService } from '../../core/auth/credential-token.service.js'
import { coreAuthRecordKinds } from '../../core/auth/record-kinds.js'
import { LIVE_VIEW_TOKEN_TTL_SEC, createLiveViewLinkProvider } from '../live-view-link.js'

const NOW = 1_800_000_000_000

interface TalkWorld {
  readonly twoWay?: boolean
  readonly mayTalk?: boolean
}

interface LogLine {
  readonly message: string
  readonly tags: unknown
}

async function setup(liveUsers: readonly string[], talk: TalkWorld = {}) {
  const logs: LogLine[] = []
  const record = (message: string, ctx?: { tags?: unknown }): void => {
    logs.push({ message, tags: ctx?.tags })
  }
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: record,
    warn: record,
    error: record,
    child: () => logger,
    withTags: () => logger,
  }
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
    cameraHasTwoWayAudio: async () => talk.twoWay === true,
    subjectMayTalk: async () => talk.mayTalk === true,
    now: () => NOW,
    logger,
  })
  return { tokens, provider, logs }
}

describe('live-view-link.mint', () => {
  it('writes one grid-view scope for one device, with control and no talk, expiring in 600 s', async () => {
    const { tokens, provider } = await setup(['u-alice'])
    const out = await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: false })
    expect(out).toEqual({
      status: 'ok',
      shareToken: 'signed.jwt',
      expiresAt: NOW + LIVE_VIEW_TOKEN_TTL_SEC * 1000,
      talk: false,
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
    await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: false })
    const grant = shareViewGrantOf((await tokens.list('u-alice'))[0]?.scopes ?? [])
    if (grant === null) throw new Error('no grant')
    expect(checkShareViewAccess(grant, 'cameraControls.list', { deviceId: 12 }).ok).toBe(true)
    expect(checkShareViewAccess(grant, 'cameraControls.run', { deviceId: 12 }).ok).toBe(true)
    expect(checkShareViewAccess(grant, 'cameraControls.run', { deviceId: 13 }).ok).toBe(false)
  })

  it('cuts the token to watching: talk-back methods and other devices are refused', async () => {
    const { tokens, provider } = await setup(['u-alice'])
    await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: false })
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
    expect(
      await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-gone', talk: true }),
    ).toEqual({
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
      cameraHasTwoWayAudio: async () => false,
      subjectMayTalk: async () => false,
      now: () => NOW,
    })
    expect(await broken.mint({ cameraDeviceId: 1, subjectUserId: 'u-alice', talk: false })).toEqual(
      {
        status: 'refused',
        reason: 'mint-failed',
      },
    )
    void provider
  })
})

describe('live-view-link.mint talk-back (planning#1298)', () => {
  const grantOf = async (
    tokens: Awaited<ReturnType<typeof setup>>['tokens'],
  ): Promise<ReturnType<typeof shareViewGrantOf>> =>
    shareViewGrantOf((await tokens.list('u-alice'))[0]?.scopes ?? [])

  it('grants talk when the camera has two-way audio and the user may talk on it', async () => {
    const { tokens, provider, logs } = await setup(['u-alice'], { twoWay: true, mayTalk: true })
    expect(
      (await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: true })).status,
    ).toBe('ok')
    const grant = await grantOf(tokens)
    expect(grant?.talk).toBe(true)
    if (grant === null) throw new Error('no grant')
    expect(checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 12 }).ok).toBe(true)
    expect(checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 13 }).ok).toBe(false)
    expect(
      logs.some(
        (l) => l.message.includes('talk granted') && JSON.stringify(l.tags) === '{"deviceId":12}',
      ),
    ).toBe(true)
  })

  it('withholds talk when the camera has no two-way audio, and still mints the view', async () => {
    const { tokens, provider, logs } = await setup(['u-alice'], { twoWay: false, mayTalk: true })
    expect(
      (await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: true })).status,
    ).toBe('ok')
    expect((await grantOf(tokens))?.talk).toBeUndefined()
    expect(
      logs.some(
        (l) =>
          l.message.includes('no two-way audio') && JSON.stringify(l.tags) === '{"deviceId":12}',
      ),
    ).toBe(true)
  })

  it('withholds talk when the user may not talk on the camera, and still mints the view', async () => {
    const { tokens, provider, logs } = await setup(['u-alice'], { twoWay: true, mayTalk: false })
    expect(
      (await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: true })).status,
    ).toBe('ok')
    expect((await grantOf(tokens))?.talk).toBeUndefined()
    expect(
      logs.some(
        (l) =>
          l.message.includes('not allowed to talk') && JSON.stringify(l.tags) === '{"deviceId":12}',
      ),
    ).toBe(true)
  })

  it('a caller that did not ask for talk never gets it, whatever the camera and the user allow', async () => {
    const { tokens, provider } = await setup(['u-alice'], { twoWay: true, mayTalk: true })
    await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: false })
    expect((await grantOf(tokens))?.talk).toBeUndefined()
  })

  it('a talk check that throws withholds talk, names the cause and still mints the view', async () => {
    const { tokens } = await setup(['u-alice'])
    const logs: string[] = []
    const record = (message: string): void => void logs.push(message)
    const logger: IScopedLogger = {
      debug: () => undefined,
      info: record,
      warn: record,
      error: record,
      child: () => logger,
      withTags: () => logger,
    }
    const provider = createLiveViewLinkProvider({
      tokens,
      liveUser: async () => true,
      cameraHasTwoWayAudio: async () => {
        throw new Error('device-manager is not available')
      },
      subjectMayTalk: async () => true,
      now: () => NOW,
      logger,
    })
    expect(
      (await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: true })).status,
    ).toBe('ok')
    expect((await grantOf(tokens))?.talk).toBeUndefined()
    expect(logs.some((m) => m.includes('could not be read'))).toBe(true)
  })

  it('the intercom refusal still refuses a token minted without talk', async () => {
    const { tokens, provider } = await setup(['u-alice'], { twoWay: false, mayTalk: false })
    await provider.mint({ cameraDeviceId: 12, subjectUserId: 'u-alice', talk: true })
    const grant = await grantOf(tokens)
    if (grant === null) throw new Error('no grant')
    const verdict = checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 12 })
    expect(verdict.ok).toBe(false)
    expect(verdict.ok === false && verdict.reason).toContain('talk-back')
  })
})

describe('live-view-link.mint controlsOnly (linked devices)', () => {
  it('writes a controls-view scope: control, no talk even when asked, camera controls only', async () => {
    const { tokens, provider } = await setup(['u-alice'], { twoWay: true, mayTalk: true })
    const out = await provider.mint({
      cameraDeviceId: 12,
      subjectUserId: 'u-alice',
      talk: true,
      controlsOnly: true,
    })
    expect(out.status).toBe('ok')
    const grant = shareViewGrantOf((await tokens.list('u-alice'))[0]?.scopes ?? [])
    expect(grant).toEqual({ kind: 'controls-view', deviceIds: [12], control: true })
    if (grant === null) throw new Error('no grant')
    expect(checkShareViewAccess(grant, 'cameraControls.list', { deviceId: 12 }).ok).toBe(true)
    expect(checkShareViewAccess(grant, 'cameraControls.run', { deviceId: 12 }).ok).toBe(true)
    expect(checkShareViewAccess(grant, 'webrtcSession.createSession', { deviceId: 12 }).ok).toBe(
      false,
    )
    expect(checkShareViewAccess(grant, 'intercom.startSession', { deviceId: 12 }).ok).toBe(false)
  })

  it('still refuses an unknown subject', async () => {
    const { provider } = await setup(['u-alice'])
    expect(
      await provider.mint({
        cameraDeviceId: 12,
        subjectUserId: 'u-gone',
        talk: false,
        controlsOnly: true,
      }),
    ).toEqual({ status: 'refused', reason: 'no-access' })
  })
})
