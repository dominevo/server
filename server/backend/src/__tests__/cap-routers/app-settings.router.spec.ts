/* eslint-disable @typescript-eslint/consistent-type-assertions -- test doubles cross typed service boundaries */
/**
 * The settings an addon's own app draws (D1350): `addonSettings.getAppSettings` and
 * `addonSettings.updatePersonSettings`, and the administrators-only session read of the home
 * scopes.
 *
 * Nothing that decides is faked: the principals come out of the REAL verifier, the caller is
 * stated by the LIVE cap router, the addons are real `BaseAddon`s serving their own schemas, and
 * the values go to the REAL preferences store on the real records engine.
 *
 * Disarm checks (each was run):
 *   - read the row of a fixed person instead of `caller.userId` → B and the administrator read A's value;
 *   - drop the `notAPerson` test → a share link, a token and a device credential write a row;
 *   - serve the home parts to everybody → a non-administrator gets the cluster form;
 *   - drop `auth: 'admin'` from the home reads → a non-administrator reads the cluster values;
 *   - skip `personPatchFindings` → an unknown key and an out-of-range value are stored;
 *   - drop `app` from the wire section → the flag is lost on the read.
 */
import { attachUserManagementInternal, type UserManagementInternal } from '@dominevo/server/system'
import {
  AppSettingsSchema,
  BaseAddon,
  createRecordsAccess,
  PersonSettingsWriteSchema,
  SettingsSchemaWithValuesSchema,
  type AppSettings,
  type ConfigUISchema,
  type CredentialTokenClaims,
  type IScopedLogger,
  type PersonSettingsWrite,
  type TokenPayload,
  type TokenScope,
} from '@dominevo/types'
import { fakeAddonContext } from '@dominevo/types/testing'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { makeRecordsWorld } from '../../../../../packages/system/src/builtins/sqlite-storage/__tests__/support/records-world.js'
import { localAuthPreferencesRecordKinds } from '../../../../../packages/system/src/builtins/local-auth/preferences-record-kinds.js'
import { UserPreferencesStore } from '../../../../../packages/system/src/builtins/local-auth/user-preferences-store.js'
import type { AddonCallGateway } from '../../core/addon/addon-call-gateway.js'
import { createCredentialVerifier, type VerifiedTokenRow } from '../../auth/credential-verifier.js'
import { agentFromPrincipal, type TrpcContext } from '../../api/trpc/trpc.context.js'
import { createAddonSettingsProvider } from '../../core/addon/addon-settings-provider.js'
import { buildCapRouterForTest, invokeProcedure } from './harness.js'

// ── the addons ───────────────────────────────────────────────────────

const PLAYER_HOME: ConfigUISchema = {
  tabs: [{ id: 'library', label: 'Library', icon: 'folder' }],
  sections: [
    {
      id: 'library',
      title: 'Library',
      titleKey: 'media:library.title',
      tab: 'library',
      app: 'media',
      fields: [
        { type: 'text', key: 'root', label: 'Root', default: '/media' },
        { type: 'number', key: 'jobs', label: 'Jobs', default: 2 },
      ],
    },
    {
      id: 'tuning',
      title: 'Tuning',
      fields: [{ type: 'number', key: 'threads', label: 'Threads', default: 4 }],
    },
  ],
}

const PLAYER_PERSON: ConfigUISchema = {
  sections: [
    {
      id: 'playback',
      title: 'Playback',
      app: 'media',
      fields: [
        { type: 'boolean', key: 'autoplay', label: 'Autoplay', default: true },
        {
          type: 'select',
          key: 'skip',
          label: 'Skip',
          default: 'button',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'button', label: 'Button' },
            { value: 'auto', label: 'Auto' },
          ],
        },
      ],
    },
    {
      id: 'look',
      title: 'Look',
      app: 'media',
      fields: [{ type: 'slider', key: 'size', label: 'Size', min: 50, max: 175, default: 100 }],
    },
    {
      id: 'elsewhere',
      title: 'Elsewhere',
      app: 'other',
      fields: [{ type: 'boolean', key: 'elsewhere', label: 'Elsewhere', default: false }],
    },
  ],
}

const SUBTITLES_PERSON: ConfigUISchema = {
  sections: [
    {
      id: 'subtitles',
      title: 'Subtitles',
      app: 'media',
      fields: [{ type: 'boolean', key: 'subtitles', label: 'Subtitles', default: false }],
    },
  ],
}

class MediaAddon extends BaseAddon<{ x: string }> {
  constructor() {
    super({ x: 'x' })
  }
  protected override scopedSettingsCapabilities(): readonly string[] {
    return ['player', 'subtitles']
  }
  protected override async clusterSettingsSchema(cap: string) {
    return cap === 'player' ? PLAYER_HOME : null
  }
  protected override async personSettingsSchema(cap: string) {
    if (cap === 'player') return PLAYER_PERSON
    return cap === 'subtitles' ? SUBTITLES_PERSON : null
  }
  protected async onInitialize() {
    return []
  }
}

async function bootMedia(): Promise<MediaAddon> {
  // The addon's own rows, in memory: the home values land here, a person's never do.
  let rows: Record<string, unknown> = {}
  const addon = new MediaAddon()
  await addon.initialize(
    fakeAddonContext({
      id: 'media-library',
      localNodeId: 'hub',
      settings: {
        readAddonStore: async () => structuredClone(rows),
        readAddonStoreResult: async () => ({ kind: 'value', value: structuredClone(rows) }),
        writeAddonStore: async (patch) => {
          rows = { ...rows, ...structuredClone(patch) }
        },
      },
    }),
  )
  return addon
}

// ── the principals, out of the real verifier ─────────────────────────

const VIEW_DEVICES: TokenScope = { type: 'category', target: 'device', access: ['view'] }

const ROWS: Record<string, VerifiedTokenRow> = {
  'jti-prefs-0000000': {
    id: 't-prefs',
    subjectId: 'u-alice',
    label: 'sync',
    scopes: [{ type: 'preferences-self' }],
  },
  'jti-share-0000000': {
    id: 't-share',
    subjectId: 'u-alice',
    label: 'share',
    scopes: [
      { type: 'share-view', grant: { kind: 'grid-view', deviceIds: [5] } },
      { type: 'preferences-self' },
    ],
  },
  'jti-root-00000000': { id: 't-root', subjectId: 'u-root', label: 'root', scopes: ['*'] },
}

function tokenClaims(jti: string): CredentialTokenClaims {
  const row = ROWS[jti]
  if (row === undefined) throw new Error(`no row ${jti}`)
  return { kind: 'credential', sub: row.subjectId, jti, scopes: [...row.scopes] }
}

const SESSIONS: Record<string, Record<string, unknown>> = {
  'jwt-alice': { userId: 'u-alice', username: 'alice', isAdmin: false, sid: 's-1' },
  'jwt-bob': { userId: 'u-bob', username: 'bob', isAdmin: false, sid: 's-2' },
  'jwt-root': { userId: 'u-root', username: 'root', isAdmin: true, sid: 's-3' },
}

const MINTED: Record<string, CredentialTokenClaims> = {
  'tok-prefs': tokenClaims('jti-prefs-0000000'),
  'tok-share': tokenClaims('jti-share-0000000'),
  'tok-root': tokenClaims('jti-root-00000000'),
}

const users = attachUserManagementInternal(
  {
    listUsers: async () => [
      { id: 'u-alice', isAdmin: false, scopes: [VIEW_DEVICES] },
      { id: 'u-bob', isAdmin: false, scopes: [] },
      { id: 'u-root', isAdmin: true, scopes: [] },
    ],
  },
  { audit: { record: async () => {} } } as unknown as UserManagementInternal,
)

const verifier = createCredentialVerifier({
  verifyJwt: (token) => {
    const payload = SESSIONS[token]
    if (payload === undefined) throw new Error('invalid signature')
    return payload as unknown as TokenPayload
  },
  verifyCredentialJwt: (token) => {
    const claims = MINTED[token]
    if (claims === undefined) throw new Error('invalid signature')
    return claims
  },
  users: () => users,
  internal: () => null,
  tokenRows: () => ({ lookupLive: async (jti) => ROWS[jti] ?? null }),
})

// ── the world ────────────────────────────────────────────────────────

const silentLogger: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => silentLogger,
  withTags: () => silentLogger,
}

interface WorldOptions {
  /** `false`: the store of the people's own values is not registered. */
  readonly preferences?: boolean
}

async function world(options: WorldOptions = {}) {
  const recordsWorld = makeRecordsWorld()
  await recordsWorld.provider.init()
  const records = createRecordsAccess({
    owner: 'local-auth',
    transport: recordsWorld.transportFor('local-auth'),
    secrets: null,
  })
  await records.declare(localAuthPreferencesRecordKinds)
  const store = new UserPreferencesStore(
    records.kind(localAuthPreferencesRecordKinds['user-preferences']),
  )
  const media = await bootMedia()
  // `down-addon` declares the app too, runs in a child, and does not answer.
  const gateway = {
    isInProcess: (addonId: string) => addonId !== 'down-addon',
    callForked: async () => {
      throw new Error('the child is not connected')
    },
  } as unknown as AddonCallGateway
  const provider = createAddonSettingsProvider({
    getAddon: (addonId) => (addonId === 'media-library' ? media : null),
    gateway,
    listAddonIds: () => ['media-library'],
    readBootstrapForm: async () => ({ sections: [] }),
    appOwners: async (appId) =>
      appId === 'media'
        ? { owners: ['media-library', 'down-addon'], failed: [] }
        : { owners: [], failed: [] },
    preferences: () => (options.preferences === false ? null : store),
    logger: silentLogger,
  })
  const router = buildCapRouterForTest('addon-settings', () => provider)
  const ctxOf = async (bearer: string): Promise<TrpcContext> => {
    const principal = await verifier.verify(bearer)
    if (principal === null) throw new Error(`${bearer} authenticates nobody`)
    return { user: agentFromPrincipal(principal) }
  }
  const call = async (bearer: string, procedure: string, input: unknown) =>
    invokeProcedure(router, procedure, await ctxOf(bearer), input)
  const read = async (bearer: string, appId = 'media'): Promise<AppSettings> => {
    const result = await call(bearer, 'getAppSettings', { appId })
    if (!result.ok) throw new Error(`getAppSettings refused: ${result.code} ${result.message}`)
    return AppSettingsSchema.parse(result.value)
  }
  const save = async (bearer: string, input: Record<string, unknown>) => {
    const result = await call(bearer, 'updatePersonSettings', {
      addonId: 'media-library',
      cap: 'player',
      patch: {},
      ...input,
    })
    if (!result.ok) throw new Error(`updatePersonSettings refused: ${result.code}`)
    return PersonSettingsWriteSchema.parse(result.value)
  }
  return { store, media, provider, router, ctxOf, call, read, save }
}

const ServedFieldSchema = z.object({ key: z.string(), value: z.unknown() })

type Part = AppSettings['parts'][number]

function partOf(settings: AppSettings, cap: string, scope: Part['scope']): Part {
  const part = settings.parts.find(
    (p) => p.addonId === 'media-library' && p.cap === cap && p.scope === scope,
  )
  if (part === undefined) throw new Error(`no ${scope} part of ${cap}`)
  return part
}

/** `key -> value` of every field of a ready part's form. */
function valuesOf(part: Part | PersonSettingsWrite): Record<string, unknown> {
  if (!('form' in part)) throw new Error('no form')
  const out: Record<string, unknown> = {}
  for (const section of part.form.sections) {
    for (const field of z.array(ServedFieldSchema).parse(section.fields)) {
      out[field.key] = field.value
    }
  }
  return out
}

describe('app settings — a person sees and changes only their own values', () => {
  it("A's choice is invisible to B and to an administrator", async () => {
    const { read, save } = await world()
    const saved = await save('jwt-alice', { patch: { skip: 'off' } })
    expect(saved).toMatchObject({ status: 'saved', revision: 1, chosen: ['skip'] })

    const alice = partOf(await read('jwt-alice'), 'player', 'person')
    expect(alice).toMatchObject({ state: 'ready', revision: 1, chosen: ['skip'] })
    expect(valuesOf(alice)).toEqual({ autoplay: true, skip: 'off', size: 100 })

    for (const bearer of ['jwt-bob', 'jwt-root']) {
      const other = partOf(await read(bearer), 'player', 'person')
      expect(other, bearer).toMatchObject({ state: 'ready', revision: 0, chosen: [] })
      expect(valuesOf(other), bearer).toEqual({ autoplay: true, skip: 'button', size: 100 })
    }
  })

  it('a person a client names is not the person served: the hub states the caller', async () => {
    const { call, save, store } = await world()
    await save('jwt-alice', { patch: { skip: 'off' } })
    const forged = { userId: 'u-alice', isAdmin: false, features: [], interactive: true }
    const result = await call('jwt-bob', 'getAppSettings', {
      appId: 'media',
      userId: 'u-alice',
      caller: forged,
    })
    if (!result.ok) throw new Error(result.code)
    expect(
      valuesOf(partOf(AppSettingsSchema.parse(result.value), 'player', 'person'))['skip'],
    ).toBe('button')

    await call('jwt-bob', 'updatePersonSettings', {
      addonId: 'media-library',
      cap: 'player',
      patch: { skip: 'auto' },
      userId: 'u-alice',
      caller: forged,
    })
    expect((await store.readAddonValues('u-alice', 'media-library')).values).toEqual({
      skip: 'off',
    })
    expect((await store.readAddonValues('u-bob', 'media-library')).values).toEqual({
      skip: 'auto',
    })
  })

  it('the row goes with the person', async () => {
    const { read, save, store } = await world()
    await save('jwt-alice', { patch: { skip: 'off' } })
    await save('jwt-bob', { patch: { skip: 'auto' } })
    await store.wipeUser('u-alice')
    expect(partOf(await read('jwt-alice'), 'player', 'person')).toMatchObject({
      revision: 0,
      chosen: [],
    })
    expect(valuesOf(partOf(await read('jwt-bob'), 'player', 'person'))['skip']).toBe('auto')
  })
})

describe('app settings — who has settings of their own', () => {
  it('a share link, a token and a device credential write nothing and read no value', async () => {
    const { ctxOf, router, save, store } = await world()
    await save('jwt-alice', { patch: { skip: 'off' } })
    const device: TrpcContext = {
      user: { ...(await ctxOf('jwt-alice')).user!, interactive: false, deviceBinding: 7 },
    }
    const attempts: ReadonlyArray<readonly [string, TrpcContext]> = [
      ['tok-share', await ctxOf('tok-share')],
      ['tok-prefs', await ctxOf('tok-prefs')],
      ['tok-root', await ctxOf('tok-root')],
      ['device credential', device],
    ]
    for (const [name, ctx] of attempts) {
      const write = await invokeProcedure(router, 'updatePersonSettings', ctx, {
        addonId: 'media-library',
        cap: 'player',
        patch: { skip: 'auto' },
      })
      // Refused by the router for what the credential may reach, or by the door for who it is.
      if (write.ok) {
        expect(write.value, name).toMatchObject({ status: 'refused', reason: 'not-a-person' })
      }
      const got = await invokeProcedure(router, 'getAppSettings', ctx, { appId: 'media' })
      if (got.ok) {
        const part = partOf(AppSettingsSchema.parse(got.value), 'player', 'person')
        expect(part, name).toMatchObject({ state: 'unavailable', reason: 'not-a-person' })
      }
    }
    expect((await store.readAddonValues('u-alice', 'media-library')).values).toEqual({
      skip: 'off',
    })
    expect((await store.readAddonValues('u-root', 'media-library')).revision).toBe(0)
  })

  it('a home part is in the answer of an administrator only', async () => {
    const { read } = await world()
    for (const bearer of ['jwt-alice', 'jwt-bob']) {
      const settings = await read(bearer)
      expect(
        settings.parts.some((part) => part.scope === 'cluster'),
        bearer,
      ).toBe(false)
      expect(JSON.stringify(settings), bearer).not.toContain('/media')
    }
    const home = partOf(await read('jwt-root'), 'player', 'cluster')
    expect(home.state).toBe('ready')
    // Only the sections that name the app: the tuning section stays in the admin.
    expect(valuesOf(home)).toEqual({ root: '/media', jobs: 2 })
  })
})

describe('app settings — the shape of the answer', () => {
  it('person parts first, then home ones; capabilities and sections in the order declared', async () => {
    const { read } = await world()
    const settings = await read('jwt-root')
    expect(settings.parts.map((p) => `${p.addonId}/${p.cap}/${p.scope}/${p.state}`)).toEqual([
      'media-library/player/person/ready',
      'media-library/subtitles/person/ready',
      'media-library/player/cluster/ready',
    ])
    const player = partOf(settings, 'player', 'person')
    if (player.state !== 'ready') throw new Error('not ready')
    // The section of another app is not in this one.
    expect(player.form.sections.map((section) => section.id)).toEqual(['playback', 'look'])
    expect(player.form.sections.every((section) => section.app === 'media')).toBe(true)
    // The same answer, asked again.
    expect(await read('jwt-root')).toEqual(settings)
  })

  it('a section carries its app, its title key and its tab, and the form its tabs', async () => {
    const { read, provider } = await world()
    const home = partOf(await read('jwt-root'), 'player', 'cluster')
    if (home.state !== 'ready') throw new Error('not ready')
    expect(home.form.tabs).toEqual([{ id: 'library', label: 'Library', icon: 'folder' }])
    expect(home.form.sections[0]).toMatchObject({
      id: 'library',
      title: 'Library',
      titleKey: 'media:library.title',
      tab: 'library',
      app: 'media',
    })
    // The flag survives the admin read of the same form, through the wire schema.
    const admin = await provider.getScopedSettings({
      addonId: 'media-library',
      cap: 'player',
      scope: 'cluster',
    })
    const wire = SettingsSchemaWithValuesSchema.parse(admin)
    expect(wire.sections.map((section) => section.app)).toEqual(['media', undefined])
  })

  it('an addon that does not answer is named, never an empty form', async () => {
    const { read } = await world()
    expect((await read('jwt-alice')).unanswered).toEqual([
      { addonId: 'down-addon', reason: 'addon-not-answering' },
    ])
    expect(await read('jwt-alice', 'nobody')).toEqual({ parts: [], unanswered: [] })
  })

  it('without the store of the people, a person part is unavailable and a write is refused', async () => {
    const { read, save } = await world({ preferences: false })
    expect(partOf(await read('jwt-alice'), 'player', 'person')).toMatchObject({
      state: 'unavailable',
      reason: 'preferences-unavailable',
    })
    expect(await save('jwt-alice', { patch: { skip: 'off' } })).toMatchObject({
      status: 'refused',
      reason: 'preferences-unavailable',
    })
  })
})

describe('app settings — a write', () => {
  it('refuses a key the schema does not declare and a value outside its field; nothing is stored', async () => {
    const { save, store } = await world()
    const refused = await save('jwt-alice', {
      patch: { autoplay: false, skip: 'sometimes', size: 400, root: '/etc', stranger: 1 },
    })
    expect(refused).toEqual({
      status: 'refused',
      reason: 'invalid',
      findings: [
        { key: 'skip', reason: 'invalid-value' },
        { key: 'size', reason: 'invalid-value' },
        { key: 'root', reason: 'unknown-key' },
        { key: 'stranger', reason: 'unknown-key' },
      ],
    })
    // Not even the valid key of the same patch.
    expect(await store.readAddonValues('u-alice', 'media-library')).toEqual({
      revision: 0,
      values: {},
    })
    expect(await save('jwt-alice', { reset: ['stranger'] })).toMatchObject({
      status: 'refused',
      findings: [{ key: 'stranger', reason: 'unknown-key' }],
    })
    expect(await save('jwt-alice', { cap: 'ghost', patch: { autoplay: false } })).toMatchObject({
      status: 'refused',
      reason: 'not-declared',
    })
  })

  it('a stale revision answers conflict with every key at its current value, and stores nothing', async () => {
    const { save, store } = await world()
    await save('jwt-alice', { patch: { skip: 'off' } })
    await save('jwt-alice', { patch: { size: 120 }, baseRevision: 1 })
    const conflict = await save('jwt-alice', { patch: { skip: 'auto', size: 60 }, baseRevision: 1 })
    expect(conflict).toMatchObject({ status: 'conflict', revision: 2, chosen: ['skip', 'size'] })
    // Every key of the capability, chosen or not, as the hub holds it now.
    expect(valuesOf(conflict)).toEqual({
      autoplay: true,
      skip: 'off',
      size: 120,
      elsewhere: false,
    })
    expect((await store.readAddonValues('u-alice', 'media-library')).values).toEqual({
      skip: 'off',
      size: 120,
    })
    const saved = await save('jwt-alice', { patch: { skip: 'auto' }, baseRevision: 2 })
    expect(saved).toMatchObject({ status: 'saved', revision: 3 })
    expect(valuesOf(saved)['skip']).toBe('auto')
  })

  it('reset gives the default back, one key or the whole capability, and leaves the other capability alone', async () => {
    const { save, store } = await world()
    await save('jwt-alice', { patch: { autoplay: false, skip: 'off', size: 120 } })
    await save('jwt-alice', { cap: 'subtitles', patch: { subtitles: true } })

    const one = await save('jwt-alice', { reset: ['skip'] })
    expect(one).toMatchObject({ status: 'saved', chosen: ['autoplay', 'size'] })
    expect(valuesOf(one)).toMatchObject({ autoplay: false, skip: 'button', size: 120 })

    // A value equal to the default stays a choice.
    const equal = await save('jwt-alice', { patch: { skip: 'button' } })
    expect(equal).toMatchObject({ chosen: ['autoplay', 'skip', 'size'] })

    const all = await save('jwt-alice', { reset: 'all' })
    expect(all).toMatchObject({ status: 'saved', chosen: [] })
    expect(valuesOf(all)).toMatchObject({ autoplay: true, skip: 'button', size: 100 })
    expect((await store.readAddonValues('u-alice', 'media-library')).values).toEqual({
      subtitles: true,
    })
  })

  it('onlyUnset keeps what the person already chose', async () => {
    const { save } = await world()
    await save('jwt-alice', { patch: { skip: 'off' } })
    const handed = await save('jwt-alice', {
      patch: { skip: 'auto', size: 150 },
      onlyUnset: true,
    })
    expect(valuesOf(handed)).toMatchObject({ skip: 'off', size: 150 })
  })

  it('what the schema no longer declares or accepts reads as the default and goes with the next save', async () => {
    const { read, save, store } = await world()
    await store.writeAddonValues('u-alice', 'media-library', {
      apply: () => ({ skip: 'gone-option', removed: 1, size: 120 }),
    })
    const part = partOf(await read('jwt-alice'), 'player', 'person')
    expect(part).toMatchObject({ chosen: ['size'] })
    expect(valuesOf(part)).toEqual({ autoplay: true, skip: 'button', size: 120 })
    await save('jwt-alice', { patch: { autoplay: false } })
    expect((await store.readAddonValues('u-alice', 'media-library')).values).toEqual({
      size: 120,
      autoplay: false,
    })
  })
})

describe('the home scopes — a session reads them as an administrator only', () => {
  const TARGET = { addonId: 'media-library', cap: 'player', scope: 'cluster' }
  const READS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['getScopedSettings', TARGET],
    ['readScopedValues', TARGET],
    ['listScopedSettings', { addonId: 'media-library' }],
    ['listSettingsIndex', {}],
  ]

  it('refuses a person who is not one, and answers an administrator', async () => {
    const { call } = await world()
    for (const [procedure, input] of READS) {
      const refused = await call('jwt-alice', procedure, input)
      expect(refused.ok, procedure).toBe(false)
      if (!refused.ok) expect(refused.code, procedure).toBe('FORBIDDEN')
      expect((await call('jwt-root', procedure, input)).ok, procedure).toBe(true)
    }
  })

  it('refuses the person scope by name on every home value method', async () => {
    const { call, media } = await world()
    const target = { ...TARGET, scope: 'person' }
    for (const procedure of ['getScopedSettings', 'readScopedValues']) {
      const result = await call('jwt-root', procedure, target)
      expect(result.ok, procedure).toBe(false)
      if (!result.ok) expect(result.code, procedure).toBe('BAD_REQUEST')
    }
    const write = await call('jwt-root', 'updateScopedSettings', {
      ...target,
      patch: { autoplay: false },
    })
    expect(write.ok).toBe(false)
    // The administrator still sees that the schema exists.
    expect(await media.listScopedSettings()).toContainEqual({
      cap: 'player',
      scope: 'person',
      sectionIds: ['playback', 'look', 'elsewhere'],
    })
  })

  it('a home write changes only the keys it names', async () => {
    const { call } = await world()
    const write = (patch: Record<string, unknown>) =>
      call('jwt-root', 'updateScopedSettings', { ...TARGET, patch })
    expect((await write({ root: '/mnt/a', jobs: 7 })).ok).toBe(true)
    expect((await write({ jobs: 3 })).ok).toBe(true)
    const values = await call('jwt-root', 'readScopedValues', TARGET)
    expect(values).toMatchObject({ ok: true, value: { root: '/mnt/a', jobs: 3, threads: 4 } })
  })
})
