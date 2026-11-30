/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- test harness mocks values across typed boundaries (simplewebauthn + AddonContext stubs); same pattern as the discoverable spec. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const swanMock = vi.hoisted(() => ({
  generateRegistrationOptions: vi.fn(),
  verifyRegistrationResponse: vi.fn(),
  generateAuthenticationOptions: vi.fn(),
  verifyAuthenticationResponse: vi.fn(),
}))
vi.mock('@simplewebauthn/server', () => swanMock)

import type {
  AddonContext,
  IScopedLogger,
  IUserPasskeysProvider,
  RecordsAccess,
} from '@dominevo/types'
import { AuthWebauthnAddon } from '../auth-webauthn.addon.js'
import { makeWebauthnTestRecords, seedTestPasskey } from './webauthn-test-records.js'

const NEW_RP = 'new.example.com'
const OLD_RP = 'old.example.com'

function makeLogger(): IScopedLogger {
  return {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
    withTags: vi.fn().mockReturnThis(),
  } as unknown as IScopedLogger
}

async function boot(opts: { rpID: string; records?: RecordsAccess }): Promise<{
  provider: IUserPasskeysProvider
  records: RecordsAccess
  logger: IScopedLogger
}> {
  const records = opts.records ?? (await makeWebauthnTestRecords())
  const logger = makeLogger()
  const ctx = {
    id: 'auth-webauthn',
    logger,
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => undefined) },
    addonConfig: {},
    dataDir: '/tmp/webauthn-test',
    nodeDataDir: '/tmp',
    kernel: { localNodeId: 'hub', devices: {} as never },
    settings: {
      readAddonStore: vi.fn(async () => ({ rpID: opts.rpID, origin: `https://${opts.rpID}` })),
      writeAddonStore: vi.fn(async () => undefined),
      readDeviceStore: vi.fn(async () => ({})),
      writeDeviceStore: vi.fn(async () => undefined),
      getSection: vi.fn(async () => ({})),
      setSection: vi.fn(async () => undefined),
    },
    api: {} as never,
    capabilities: {
      get: vi.fn(() => undefined),
      getCollection: vi.fn(() => undefined),
      getCollectionEntries: vi.fn(() => undefined),
    },
    deps: {} as never,
    useCapability: vi.fn(),
    acquireCapability: vi.fn(),
    onCapabilityStateChange: vi.fn(),
    records,
  } as unknown as AddonContext
  const addon = new AuthWebauthnAddon()
  const init = await addon.initialize(ctx)
  const list = init === undefined ? [] : (init.providers ?? [])
  const registration = list.find((r) => r.capability.name === 'user-passkeys')
  if (!registration) throw new Error('user-passkeys provider not registered')
  return { provider: registration.provider as IUserPasskeysProvider, records, logger }
}

function response(challenge: string, credentialId: string): Record<string, unknown> {
  const clientData = { type: 'webauthn.get', challenge, origin: `https://${NEW_RP}` }
  return {
    id: credentialId,
    rawId: credentialId,
    type: 'public-key',
    response: {
      clientDataJSON: Buffer.from(JSON.stringify(clientData)).toString('base64url'),
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  swanMock.generateRegistrationOptions.mockResolvedValue({ challenge: 'reg-chal' })
  swanMock.generateAuthenticationOptions.mockResolvedValue({ challenge: 'auth-chal' })
  swanMock.verifyRegistrationResponse.mockResolvedValue({
    verified: true,
    registrationInfo: {
      credential: { id: 'cred-new', publicKey: new Uint8Array([1, 2, 3]), counter: 0 },
    },
  })
  swanMock.verifyAuthenticationResponse.mockResolvedValue({
    verified: true,
    authenticationInfo: { newCounter: 9 },
  })
})

describe('passkey RP ID recording and status', () => {
  it('records the RP ID at registration', async () => {
    const { provider } = await boot({ rpID: NEW_RP })
    await provider.beginRegistration({ userId: 'u-1', username: 'alice' })
    await provider.finishRegistration({
      userId: 'u-1',
      response: response('reg-chal', 'cred-new'),
      label: 'Phone',
    })
    const [row] = await provider.listPasskeys({ userId: 'u-1' })
    expect(row?.rpId).toBe(NEW_RP)
    expect(row?.status).toBe('current')
  })

  it('derives current / orphaned / unknown in listPasskeys', async () => {
    const records = await makeWebauthnTestRecords()
    await seedTestPasskey(records, { credentialId: 'c-cur', rpId: NEW_RP })
    await seedTestPasskey(records, { credentialId: 'c-old', rpId: OLD_RP })
    await seedTestPasskey(records, { credentialId: 'c-unk', rpId: null })
    const { provider } = await boot({ rpID: NEW_RP, records })
    const byId = Object.fromEntries(
      (await provider.listPasskeys({ userId: 'u-1' })).map((p) => [p.credentialId, p]),
    )
    expect(byId['c-cur']?.status).toBe('current')
    expect(byId['c-old']).toMatchObject({ status: 'orphaned', rpId: OLD_RP })
    expect(byId['c-unk']).toMatchObject({ status: 'unknown', rpId: null })
  })

  it('a verified assertion rebinds an unknown passkey to the RP ID it verified against', async () => {
    const records = await makeWebauthnTestRecords()
    await seedTestPasskey(records, { credentialId: 'c-unk', rpId: null })
    const { provider } = await boot({ rpID: NEW_RP, records })
    await provider.beginAuthentication({ userId: 'u-1' })
    const out = await provider.finishAuthentication({
      userId: 'u-1',
      response: response('auth-chal', 'c-unk'),
    })
    expect(out.verified).toBe(true)
    const [row] = await provider.listPasskeys({ userId: 'u-1' })
    expect(row).toMatchObject({ rpId: NEW_RP, status: 'current' })
  })

  it('an assertion that does not verify leaves the RP ID alone', async () => {
    const records = await makeWebauthnTestRecords()
    await seedTestPasskey(records, { credentialId: 'c-unk', rpId: null })
    swanMock.verifyAuthenticationResponse.mockResolvedValue({ verified: false })
    const { provider } = await boot({ rpID: NEW_RP, records })
    await provider.beginAuthentication({ userId: 'u-1' })
    await provider.finishAuthentication({
      userId: 'u-1',
      response: response('auth-chal', 'c-unk'),
    })
    const [row] = await provider.listPasskeys({ userId: 'u-1' })
    expect(row?.rpId).toBeNull()
  })
})

describe('previewRpIdChange', () => {
  it('counts, per user, the passkeys a candidate endpoint would orphan', async () => {
    const records = await makeWebauthnTestRecords()
    await seedTestPasskey(records, { credentialId: 'a1', userId: 'u-1', rpId: OLD_RP })
    await seedTestPasskey(records, { credentialId: 'a2', userId: 'u-1', rpId: NEW_RP })
    await seedTestPasskey(records, { credentialId: 'b1', userId: 'u-2', rpId: null })
    await seedTestPasskey(records, { credentialId: 'c1', userId: 'u-3', rpId: NEW_RP })
    // Pinned RP ID is irrelevant to the preview only when none is pinned; use the
    // derived path: no pin, so the candidate endpoint decides.
    const { provider } = await boot({ rpID: '', records })
    const preview = await provider.previewRpIdChange({
      publicEndpoint: `https://${NEW_RP}:8443/`,
    })
    expect(preview.candidateRpId).toBe(NEW_RP)
    expect(preview.users).toEqual([
      { userId: 'u-1', orphaned: 1, unknown: 0 },
      { userId: 'u-2', orphaned: 0, unknown: 1 },
    ])
    // No credential material leaves the provider.
    expect(JSON.stringify(preview)).not.toMatch(/publicKey|credentialId/)
  })

  it('a pinned RP ID wins over the candidate endpoint', async () => {
    const records = await makeWebauthnTestRecords()
    await seedTestPasskey(records, { credentialId: 'a1', userId: 'u-1', rpId: OLD_RP })
    const { provider } = await boot({ rpID: OLD_RP, records })
    const preview = await provider.previewRpIdChange({ publicEndpoint: NEW_RP })
    expect(preview).toEqual({ candidateRpId: OLD_RP, users: [] })
  })
})
