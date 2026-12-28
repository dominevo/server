/**
 * planning#1530 - the value of every extra request header is a secret: it lives in the keychain, the
 * provider row holds a marker, no answer or log line carries it, and nothing is sent without it.
 * Every value below is fabricated.
 */
import { isSecretMarker, recordSecretRef, SECRET_CLEAR } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { LlmCallRequest, LlmClient } from '../client/llm-client.js'
import { DefaultsStore } from '../defaults-store.js'
import {
  extraHeadersOf,
  HeaderValueUnavailableError,
  httpConnectionFrom,
  httpConnectionOf,
} from '../kinds/http-connection.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import { ProviderStore } from '../provider-store.js'
import { aiRecordKinds } from '../record-kinds.js'
import { REDACTED_MARKER } from '../secrets.js'
import { type TestChatEvent, TestChatRequestSchema } from '../test-chat/contract.js'
import { runTestChatStream } from '../test-chat/run-stream.js'
import { NO_ACCOUNTS } from './support/accounts.js'
import { type FakeRecords, makeAiRecords } from './support/fake-records.js'
import { createTestLogger } from './support/logger.js'
import { TEXT_ONLY } from './support/profile.js'
import { QUIET_WATCH } from './support/quiet-watch.js'

const TOKEN = 'fake-gateway-token-0001'
const TEAM = 'fake-team-0002'
const KEY = 'fake-key-0003'
const BASE = { baseUrl: 'https://llm.example.com/v1' } as const
const ID = 'prov-a'

async function setup(world?: FakeRecords) {
  const records = world ?? (await makeAiRecords())
  const { logger, entries } = createTestLogger()
  const store = ProfileStore.of(records.records, logger)
  const calls: LlmCallRequest[] = []
  const client: LlmClient = {
    supports: () => true,
    generate: async (request) => {
      calls.push(request)
      return {
        ok: true,
        text: 'ok',
        model: 'm',
        usage: { inputTokens: 1, outputTokens: 1 },
        truncated: false,
        latencyMs: 1,
      }
    },
    openStream: async () => ({ kind: 'unsupported' }),
  }
  const listed: Headers[] = []
  const listModelsFetch: typeof fetch = async (_url, init) => {
    listed.push(new Headers(init?.headers))
    return new Response(JSON.stringify({ data: [{ id: 'm' }] }), { status: 200 })
  }
  const { provider, profiles } = buildLlmProvider({
    accounts: NO_ACCOUNTS,
    watch: QUIET_WATCH,
    store,
    defaults: DefaultsStore.of(records.records),
    client,
    usage: { record: async () => {}, rollup: async () => [] },
    listModelsFetch,
    logger,
  })
  const save = (providerConfig: Record<string, unknown>, id: string = ID) =>
    provider.saveProvider({
      addonId: 'ai',
      id,
      providerType: 'openai-compatible',
      name: 'Gateway',
      providerConfig,
    })
  return { world: records, store, provider, profiles, calls, listed, logs: entries, save }
}

type Setup = Awaited<ReturnType<typeof setup>>

function row(world: FakeRecords, id = ID): Record<string, unknown> | undefined {
  return world.tables.get('llm-providers')?.get(id)?.data
}

function refOf(header: string): string {
  return recordSecretRef('ai', 'llm-providers', ID, `extraHeaders[${header}].value`)
}

async function sentHeaders(s: Setup): Promise<Record<string, string> | undefined> {
  const stored = await s.store.providers.getById(ID)
  return extraHeadersOf(httpConnectionFrom(stored?.providerConfig ?? {}))
}

const TWO = {
  ...BASE,
  extraHeaders: [
    { name: 'X-Gateway', value: TOKEN },
    { name: 'X-Team', value: TEAM },
  ],
}

/** The row an older version wrote: header values in plain text inside `providerConfig`. */
function seedPlain(world: FakeRecords, extraHeaders: unknown = TWO.extraHeaders): void {
  const keyRef = recordSecretRef('ai', 'llm-providers', ID, 'apiKey')
  world.keychain.values.set(keyRef, KEY)
  world.seed('llm-providers', {
    id: ID,
    data: {
      providerType: 'openai-compatible',
      name: 'Gateway',
      providerConfig: { ...BASE, extraHeaders },
      apiKey: { $secret: keyRef, v: 1 },
    },
  })
}

async function saveProfileOn(s: Setup): Promise<void> {
  const body = aiRecordKinds['llm-profiles'].schema.parse({
    name: 'P',
    addonId: 'ai',
    model: 'm',
    abilities: TEXT_ONLY,
    providerId: ID,
  })
  const { apiKey: _slot, enabled: _on, ...rest } = body
  await s.store.upsert({ ...rest, id: 'p', enabled: true })
}

describe('where a header value is kept', () => {
  it('the kind declares it as a secret, addressed by the header name', () => {
    const { declaration } = aiRecordKinds['llm-providers']
    expect(declaration.secretPaths).toEqual(['apiKey', 'extraHeaders[].value'])
    expect(declaration.secretArrayKeys).toEqual({ extraHeaders: 'name' })
  })

  it('in the keychain; the row holds the name and a marker', async () => {
    const s = await setup()
    await s.save(TWO)
    expect(JSON.stringify(row(s.world))).not.toMatch(/fake-/)
    expect(row(s.world)?.['providerConfig']).toEqual(BASE)
    expect(row(s.world)?.['extraHeaders']).toEqual([
      { name: 'X-Gateway', value: { $secret: refOf('X-Gateway'), v: 1 } },
      { name: 'X-Team', value: { $secret: refOf('X-Team'), v: 1 } },
    ])
    expect(s.world.keychain.values.get(refOf('X-Gateway'))).toBe(TOKEN)
    expect(await sentHeaders(s)).toEqual({ 'X-Gateway': TOKEN, 'X-Team': TEAM })
  })

  it('a locked keychain refuses the save and writes nothing', async () => {
    const s = await setup()
    s.world.keychain.setLocked(true)
    await expect(s.save(TWO)).rejects.toThrow(/cannot be stored/)
    expect(row(s.world)).toBeUndefined()
  })

  it('the refusal says what to do once, not twice', async () => {
    const s = await setup()
    s.world.keychain.setLocked(true)
    const refusal: unknown = await s.save(TWO).catch((err: unknown) => err)
    const message = refusal instanceof Error ? refusal.message : ''
    expect(message.match(/Unlock the keychain/g)).toHaveLength(1)
    expect(message.match(/save again/g)).toHaveLength(1)
  })
})

describe('no answer carries a header value', () => {
  it('neither the save, the provider list nor a saved profile', async () => {
    const s = await setup()
    const saved = await s.save(TWO)
    const listed = await s.provider.listProviders({})
    const body = aiRecordKinds['llm-profiles'].schema.parse({
      name: 'P',
      addonId: 'ai',
      model: 'm',
      abilities: TEXT_ONLY,
      providerId: ID,
    })
    const { apiKey: _slot, enabled: _on, ...rest } = body
    const profile = await s.profiles.save({ ...rest, id: 'p', enabled: true })
    for (const answer of [saved, listed, profile]) {
      expect(JSON.stringify(answer)).not.toMatch(/fake-/)
    }
    expect(saved.providerConfig['extraHeaders']).toEqual([
      { name: 'X-Gateway', value: REDACTED_MARKER },
      { name: 'X-Team', value: REDACTED_MARKER },
    ])
  })

  it('nor from a row whose values were not moved yet', async () => {
    const s = await setup()
    seedPlain(s.world)
    expect(JSON.stringify(await s.provider.listProviders({}))).not.toMatch(/fake-/)
  })

  it('nor a model listing the endpoint refused by repeating it', async () => {
    const world = await makeAiRecords()
    const { provider } = buildLlmProvider({
      accounts: NO_ACCOUNTS,
      watch: QUIET_WATCH,
      store: ProfileStore.of(world.records),
      defaults: DefaultsStore.of(world.records),
      client: {
        supports: () => true,
        generate: async () => ({ ok: false, code: 'unavailable', message: '' }),
        openStream: async () => ({ kind: 'unsupported' }),
      },
      usage: { record: async () => {}, rollup: async () => [] },
      listModelsFetch: async () =>
        new Response(JSON.stringify({ error: `bad token ${TOKEN}` }), { status: 401 }),
    })
    const result = await provider.listModels({
      addonId: 'ai',
      providerType: 'openai-compatible',
      connection: TWO,
    })
    expect(result).toMatchObject({ ok: false, code: 'auth' })
    expect(JSON.stringify(result)).not.toContain(TOKEN)
  })
})

describe('saving over stored headers', () => {
  it.each([
    ['the marker', { value: REDACTED_MARKER }],
    ['nothing', {}],
    ['an empty string', { value: '' }],
  ])('%s keeps the stored value', async (_what, untouched) => {
    const s = await setup()
    await s.save(TWO)
    await s.save({
      ...BASE,
      extraHeaders: [{ name: 'X-Gateway', ...untouched }, TWO.extraHeaders[1]],
    })
    expect(await sentHeaders(s)).toEqual({ 'X-Gateway': TOKEN, 'X-Team': TEAM })
  })

  it('a typed value replaces one header and leaves the other', async () => {
    const s = await setup()
    await s.save(TWO)
    await s.save({
      ...BASE,
      extraHeaders: [
        { name: 'X-Gateway', value: 'fake-new' },
        { name: 'X-Team', value: REDACTED_MARKER },
      ],
    })
    expect(await sentHeaders(s)).toEqual({ 'X-Gateway': 'fake-new', 'X-Team': TEAM })
  })

  it('removing a header removes its secret, and only its own', async () => {
    const s = await setup()
    await s.save(TWO)
    await s.save({ ...BASE, extraHeaders: [{ name: 'X-Team', value: REDACTED_MARKER }] })
    expect([...s.world.keychain.values.keys()]).toEqual([refOf('X-Team')])
    await s.save(BASE)
    expect(s.world.keychain.values.size).toBe(0)
    expect(await sentHeaders(s)).toBeUndefined()
  })

  it('deleting the provider removes every secret', async () => {
    const s = await setup()
    await s.save({ ...TWO, apiKey: KEY })
    expect(s.world.keychain.values.size).toBe(3)
    await s.provider.deleteProvider({ addonId: 'ai', id: ID })
    expect(s.world.keychain.values.size).toBe(0)
  })

  it('an explicit clear leaves the header, sent empty, with no secret', async () => {
    const s = await setup()
    await s.save(TWO)
    const saved = await s.save({ ...BASE, extraHeaders: [{ name: 'X-Team', value: SECRET_CLEAR }] })
    expect(s.world.keychain.values.size).toBe(0)
    expect(await sentHeaders(s)).toEqual({ 'X-Team': '' })
    expect(saved.providerConfig['extraHeaders']).toEqual([{ name: 'X-Team', value: '' }])
  })

  it('a renamed header with no value typed is refused, and nothing changes', async () => {
    const s = await setup()
    await s.save(TWO)
    await expect(
      s.save({ ...BASE, extraHeaders: [{ name: 'X-Renamed', value: REDACTED_MARKER }] }),
    ).rejects.toThrow(/X-Renamed.*no stored value/)
    expect(await sentHeaders(s)).toEqual({ 'X-Gateway': TOKEN, 'X-Team': TEAM })
  })

  it('while the keychain is locked, an untouched save keeps every value', async () => {
    const s = await setup()
    await s.save({ ...TWO, apiKey: KEY })
    s.world.keychain.setLocked(true)
    await s.save({
      baseUrl: 'https://other.example.net/v1',
      extraHeaders: TWO.extraHeaders.map(({ name }) => ({ name, value: REDACTED_MARKER })),
    })
    s.world.keychain.setLocked(false)
    const stored = await s.store.providers.getById(ID)
    expect(stored?.providerConfig).toEqual({
      ...TWO,
      baseUrl: 'https://other.example.net/v1',
      apiKey: KEY,
    })
  })
})

describe('a header whose value cannot be read is never written as an empty one', () => {
  const draft = (id: string, providerConfig: Record<string, unknown>) => ({
    id,
    providerType: 'openai-compatible',
    name: 'Copy',
    providerConfig,
  })

  it('under another id the save is refused by name, and nothing is written', async () => {
    const s = await setup()
    await s.save(TWO)
    s.world.keychain.setLocked(true)
    const unread = await s.store.providers.getById(ID)
    const refusal: unknown = await s.store.providers
      .upsert(draft('prov-copy', unread?.providerConfig ?? {}))
      .catch((err: unknown) => err)
    expect(refusal).toBeInstanceOf(HeaderValueUnavailableError)
    expect(refusal instanceof HeaderValueUnavailableError ? refusal.header : '').toBe('X-Gateway')
    expect(row(s.world, 'prov-copy')).toBeUndefined()
    s.world.keychain.setLocked(false)
    await expect(
      s.store.providers.upsert(draft('prov-copy', unread?.providerConfig ?? {})),
    ).rejects.toBeInstanceOf(HeaderValueUnavailableError)
    expect(row(s.world, 'prov-copy')).toBeUndefined()
  })

  it('nor under the same id for a name that row never stored', async () => {
    const s = await setup()
    await s.save(TWO)
    await expect(
      s.store.providers.upsert(
        draft(ID, { ...BASE, extraHeaders: [{ name: 'X-Gateway' }, { name: 'X-Never' }] }),
      ),
    ).rejects.toThrow(/X-Never/)
    expect(await sentHeaders(s)).toEqual({ 'X-Gateway': TOKEN, 'X-Team': TEAM })
  })
})

describe('a header that cannot be read stops the call', () => {
  async function lockedSetup(): Promise<Setup> {
    const s = await setup()
    await s.save(TWO)
    await saveProfileOn(s)
    s.world.keychain.setLocked(true)
    return s
  }

  it('a generation fails as unavailable and nothing is sent', async () => {
    const s = await lockedSetup()
    const result = await s.provider.generate({ consumer: 'spec', profileId: 'p', prompt: 'hi' })
    expect(result).toMatchObject({ ok: false, code: 'unavailable' })
    expect(s.calls).toHaveLength(0)
    s.world.keychain.setLocked(false)
    expect(
      await s.provider.generate({ consumer: 'spec', profileId: 'p', prompt: 'hi' }),
    ).toMatchObject({ ok: true })
  })

  it('the provider list still names every header as set, and says why it is locked', async () => {
    const s = await lockedSetup()
    const [listed] = await s.provider.listProviders({})
    expect(listed?.providerConfig['extraHeaders']).toEqual([
      { name: 'X-Gateway', value: REDACTED_MARKER },
      { name: 'X-Team', value: REDACTED_MARKER },
    ])
    expect(listed?.hasKey).toBe(false)
    expect(listed?.keyLocked).toBeDefined()
  })

  it('a value the keychain lost is the same refusal, never a call without the header', async () => {
    const s = await setup()
    await s.save(TWO)
    await saveProfileOn(s)
    s.world.keychain.values.delete(refOf('X-Gateway'))
    expect(
      await s.provider.generate({ consumer: 'spec', profileId: 'p', prompt: 'hi' }),
    ).toMatchObject({ ok: false, code: 'unavailable' })
    expect(s.calls).toHaveLength(0)
  })

  it('a model listing answers auth and dials nothing', async () => {
    const s = await lockedSetup()
    expect(await s.provider.testProvider({ addonId: 'ai', providerId: ID })).toMatchObject({
      ok: false,
      code: 'auth',
    })
    expect(s.listed).toHaveLength(0)
  })

  it('a model listing with untouched headers sends the stored values', async () => {
    const s = await setup()
    await s.save(TWO)
    await s.provider.listModels({
      addonId: 'ai',
      providerId: ID,
      connection: { ...BASE, extraHeaders: [{ name: 'X-Gateway', value: REDACTED_MARKER }] },
    })
    expect(s.listed[0]?.get('x-gateway')).toBe(TOKEN)
  })

  it('the test chat ends as unavailable before it dials', async () => {
    const s = await lockedSetup()
    const events: TestChatEvent[] = []
    let dialed = 0
    await runTestChatStream(
      {
        getProfile: (id) => s.store.getById(id),
        lockedReason: (id) => s.store.lockedReason(id),
        openStream: async () => {
          dialed += 1
          return { kind: 'unsupported' }
        },
        generateOnce: async () => {
          dialed += 1
          return { ok: false, code: 'unavailable', message: '' }
        },
        recordUsage: async () => {},
        getSnapshot: async () => null,
        getTrackMedia: async () => [],
        logger: createTestLogger().logger,
        now: () => 0,
      },
      TestChatRequestSchema.parse({
        profileId: 'p',
        messages: [{ role: 'user', content: 'ping' }],
      }),
      (event) => events.push(event),
      new AbortController().signal,
    )
    expect(dialed).toBe(0)
    expect(events.at(-1)).toMatchObject({ kind: 'error', code: 'unavailable' })
  })

  it('no wire can be built from it: the header is named, never left out', async () => {
    const s = await lockedSetup()
    const profile = await s.store.getById('p')
    if (profile === null) throw new Error('the profile is stored')
    expect(() => extraHeadersOf(httpConnectionOf(profile))).toThrow(HeaderValueUnavailableError)
    expect(httpConnectionOf(profile).baseUrl).toBe(BASE.baseUrl)
  })
})

describe('the values an older version stored in plain text are moved once, at start', () => {
  it('to the keychain; the row keeps markers, the key and everything else', async () => {
    const s = await setup()
    seedPlain(s.world)
    await s.store.providers.sealPlainHeaders()
    expect(JSON.stringify(row(s.world))).not.toMatch(/fake-/)
    expect(row(s.world)?.['providerConfig']).toEqual(BASE)
    expect(isSecretMarker(row(s.world)?.['apiKey'])).toBe(true)
    expect((await s.store.providers.getById(ID))?.providerConfig).toEqual({ ...TWO, apiKey: KEY })
    expect(JSON.stringify(s.logs)).not.toMatch(/fake-/)
  })

  it('a second start writes nothing', async () => {
    const s = await setup()
    seedPlain(s.world)
    await s.store.providers.sealPlainHeaders()
    const after = s.world.tables.get('llm-providers')?.get(ID)
    await s.store.providers.sealPlainHeaders()
    expect(s.world.tables.get('llm-providers')?.get(ID)).toBe(after)
  })

  it('keeps an empty value and collapses a repeated name to the one that was sent', async () => {
    const s = await setup()
    seedPlain(s.world, [
      { name: 'X-Team', value: 'fake-shadowed' },
      { name: 'X-Flag', value: '' },
      { name: 'X-Team', value: TEAM },
    ])
    const before = await sentHeaders(s)
    await s.store.providers.sealPlainHeaders()
    expect(await sentHeaders(s)).toEqual(before)
    expect(before).toEqual({ 'X-Team': TEAM, 'X-Flag': '' })
  })

  it('a refused keychain write changes nothing, says so without a value, and is retried', async () => {
    const s = await setup()
    seedPlain(s.world)
    const before = s.world.tables.get('llm-providers')?.get(ID)
    s.world.keychain.setLocked(true)
    await s.store.providers.sealPlainHeaders()
    expect(s.world.tables.get('llm-providers')?.get(ID)).toBe(before)
    const warned = s.logs.filter((l) => l.level === 'warn')
    expect(warned).toHaveLength(1)
    expect(JSON.stringify(s.logs)).not.toMatch(/fake-/)
    s.world.keychain.setLocked(false)
    await s.store.providers.sealPlainHeaders()
    expect(JSON.stringify(row(s.world))).not.toMatch(/fake-/)
  })

  describe('a move the start could not make (the keychain was locked)', () => {
    async function refusedAtStart(): Promise<Setup> {
      const s = await setup()
      seedPlain(s.world)
      s.world.keychain.setLocked(true)
      await s.store.providers.sealPlainHeaders()
      expect(JSON.stringify(row(s.world))).toMatch(/fake-gateway/)
      return s
    }
    const OTHER = {
      id: 'prov-other',
      providerType: 'openai-compatible',
      name: 'Other',
      providerConfig: BASE,
    }

    it.each([
      ['a read of that provider', (s: Setup) => s.store.providers.getById(ID)],
      ['a read of the list', (s: Setup) => s.store.providers.list()],
      ['a save of any provider', (s: Setup) => s.store.providers.upsert(OTHER)],
    ])('is made by %s once the keychain is open', async (_what, touch) => {
      const s = await refusedAtStart()
      s.world.keychain.setLocked(false)
      await touch(s)
      expect(JSON.stringify(row(s.world))).not.toMatch(/fake-/)
      expect(s.world.keychain.values.get(refOf('X-Gateway'))).toBe(TOKEN)
      expect(await sentHeaders(s)).toEqual({ 'X-Gateway': TOKEN, 'X-Team': TEAM })
      expect(JSON.stringify(s.logs)).not.toMatch(/fake-/)
    })

    it('while it stays locked every read still serves the plain values, and the warning is said once', async () => {
      const s = await refusedAtStart()
      expect(await sentHeaders(s)).toEqual({ 'X-Gateway': TOKEN, 'X-Team': TEAM })
      await s.store.providers.list()
      expect(JSON.stringify(row(s.world))).toMatch(/fake-gateway/)
      expect(s.logs.filter((l) => l.level === 'warn')).toHaveLength(1)
    })

    it('once made, a read asks for nothing more', async () => {
      const s = await refusedAtStart()
      s.world.keychain.setLocked(false)
      await s.store.providers.getById(ID)
      const handle = s.world.records.kind(aiRecordKinds['llm-providers'])
      const query = vi.spyOn(handle, 'query')
      await s.store.providers.getById(ID)
      expect(query).not.toHaveBeenCalled()
    })
  })

  it('a write that fails half way puts nothing in the row, and one bad row does not stop the next', async () => {
    const s = await setup()
    seedPlain(s.world)
    s.world.seed('llm-providers', {
      id: 'prov-b',
      data: { providerType: 'openai-compatible', name: 'B', providerConfig: TWO },
    })
    const { access } = s.world.keychain
    const put = access.put
    vi.spyOn(access, 'put').mockImplementation(async (ref, value) => {
      if (ref === refOf('X-Team')) throw new Error(`refused ${value}`)
      return put(ref, value)
    })
    const before = s.world.tables.get('llm-providers')?.get(ID)
    await s.store.providers.sealPlainHeaders()
    expect(s.world.tables.get('llm-providers')?.get(ID)).toBe(before)
    expect(s.world.keychain.values.has(refOf('X-Gateway'))).toBe(false)
    expect(JSON.stringify(row(s.world, 'prov-b'))).not.toMatch(/fake-/)
    expect(JSON.stringify(s.logs)).not.toMatch(/fake-/)
  })

  it('a list that cannot be read changes nothing and does not stop the start', async () => {
    const s = await setup()
    seedPlain(s.world)
    const before = s.world.tables.get('llm-providers')?.get(ID)
    const { logger, entries } = createTestLogger()
    const handle = s.world.records.kind(aiRecordKinds['llm-providers'])
    vi.spyOn(handle, 'query').mockRejectedValue(new Error('settings store is closed'))
    await new ProviderStore(handle, logger).sealPlainHeaders()
    expect(s.world.tables.get('llm-providers')?.get(ID)).toBe(before)
    expect(entries.filter((l) => l.level === 'warn')).toHaveLength(1)
  })
})
