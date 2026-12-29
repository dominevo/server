/**
 * LLM profiles served as `integration-instances`. The records world is the real facade over an
 * in-memory transport, so a key that was not routed through the keychain fails here. Every key is
 * fabricated.
 */
import { clearInstanceSwitches, isInstanceOn, type LlmGenerateResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { LlmClient } from '../client/llm-client.js'
import { DefaultsStore } from '../defaults-store.js'
import type { ModelStarter } from '../engines/model-preparer.js'
import { createLlmInstances, formSchemaOf } from '../instances.js'
import { descriptorOf } from '../kinds/descriptors.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import { resolveProfile } from '../resolve-profile.js'
import type { UsageRecorder } from '../usage/usage-port.js'
import { NO_ACCOUNTS } from './support/accounts.js'
import { makeAiRecords } from './support/fake-records.js'
import { QUIET_WATCH } from './support/quiet-watch.js'

const URL_MARK = 'https://gw.example.com/marked-91c2/v1'

const OK: LlmGenerateResult = {
  ok: true,
  text: 'ok',
  model: 'm',
  usage: { inputTokens: 1, outputTokens: 1 },
  truncated: false,
  latencyMs: 7,
}

const NO_USAGE: UsageRecorder = {
  record: async () => {},
  rollup: async () => [],
}

async function world(
  answer: () => Promise<LlmGenerateResult> = async () => OK,
  testBudgetMs?: number,
) {
  clearInstanceSwitches()
  const prepared: string[] = []
  const preparer: ModelStarter = {
    prepare: () => undefined,
    prepareProfile: ({ id, enabled }) => {
      if (enabled) prepared.push(id)
    },
    isRunning: () => false,
  }
  const w = await makeAiRecords()
  const store = ProfileStore.of(w.records)
  const client: LlmClient = {
    supports: () => true,
    generate: async () => answer(),
    openStream: async () => ({ kind: 'unsupported' }),
  }
  const { profiles } = buildLlmProvider({
    accounts: NO_ACCOUNTS,
    watch: QUIET_WATCH,
    store,
    defaults: DefaultsStore.of(w.records),
    client,
    usage: NO_USAGE,
    preparer,
  })
  const instances = createLlmInstances({
    watch: QUIET_WATCH,
    store,
    profiles,
    preparer,
    records: w.records,
    ...(testBudgetMs !== undefined ? { testBudgetMs } : {}),
  })
  return { w, store, instances, prepared }
}

type World = Awaited<ReturnType<typeof world>>

const rawRow = (w: World, id: string) => w.w.tables.get('llm-profiles')?.get(id)?.data

async function withProviders(w: World): Promise<void> {
  await w.store.providers.upsert({
    id: 'prov-cloud',
    providerType: 'anthropic',
    name: 'Cloud',
    providerConfig: { baseUrl: URL_MARK },
  })
  await w.store.providers.upsert({
    id: 'prov-lan',
    providerType: 'lmstudio',
    name: 'LAN',
    providerConfig: { baseUrl: 'http://mac.lan:1234/v1' },
  })
  await w.store.providers.upsert({
    id: 'prov-local',
    providerType: 'managed-local',
    name: 'Local',
    providerConfig: { nodeId: 'hub' },
  })
}

async function createCloud(w: World) {
  return w.instances.createInstance({
    id: 'a',
    name: 'Claude',
    values: { providerId: 'prov-cloud', model: 'claude-x', temperature: 0.4 },
  })
}

describe('llm profiles as integration-instances', () => {
  it('serves one profile kind, configured for the llm function cap', async () => {
    const { instances } = await world()
    const described = await instances.describe()
    expect(described.kinds?.map((k) => k.id)).toEqual(['llm-profile'])
    expect(described.kinds?.every((k) => k.functionCap === 'llm' && k.canTest === true)).toBe(true)
    expect(described).toMatchObject({ canTest: true, instanceMode: 'multiple', mintsId: true })
  })

  it('the form shows name, provider, model and temperature, the rest under a collapsed Advanced', async () => {
    const w = await world()
    await withProviders(w)
    const form = await w.instances.instanceFormSchema({ id: null, kind: undefined })
    const [general, advanced] = form.sections
    expect(general?.fields.map((f) => f.key)).toEqual([
      'name',
      'providerId',
      'model',
      'temperature',
    ])
    expect(advanced).toMatchObject({ id: 'advanced', style: 'accordion', defaultCollapsed: true })
    expect(advanced?.fields.length).toBeGreaterThan(0)
    const keys = form.sections.flatMap((s) => s.fields.map((f) => f.key))
    for (const connection of ['baseUrl', 'apiKey', 'nodeId', 'extraHeaders']) {
      expect(keys).not.toContain(connection)
    }
    const picker = general?.fields.find((f) => f.key === 'providerId')
    expect(picker).toMatchObject({
      type: 'select',
      options: [
        { value: 'prov-cloud', label: 'Cloud' },
        { value: 'prov-lan', label: 'LAN' },
        { value: 'prov-local', label: 'Local' },
      ],
    })
  })

  it('formSchemaOf puts every non-temperature parameter of the wire under Advanced', () => {
    const descriptor = descriptorOf('anthropic')
    if (descriptor === null) throw new Error('no anthropic descriptor')
    const form = formSchemaOf(descriptor, [])
    const upFront = form.sections[0]?.fields.map((f) => f.key)
    expect(upFront).toEqual(['name', 'providerId', 'model', 'temperature'])
  })

  it('creating a profile needs a provider, and a missing one is refused by name', async () => {
    const w = await world()
    await withProviders(w)
    await expect(
      w.instances.createInstance({ id: 'x', name: 'x', values: { model: 'm' } }),
    ).rejects.toThrow(/choose the provider/)
    await expect(
      w.instances.createInstance({ id: 'x', name: 'x', values: { providerId: 'ghost' } }),
    ).rejects.toThrow(/provider "ghost" not found/)
  })

  it('lists a profile with its provider id, and no connection or key field', async () => {
    const w = await world()
    await withProviders(w)
    await createCloud(w)
    const [listed] = await w.instances.listInstances()
    expect(listed).toMatchObject({ id: 'a', name: 'Claude', kind: 'llm-profile', enabled: true })
    expect(listed?.formValues.providerId).toBe('prov-cloud')
    expect(listed?.formValues.temperature).toBe(0.4)
    expect(listed?.formValues).not.toHaveProperty('baseUrl')
    expect(listed?.formValues).not.toHaveProperty('apiKey')
    expect(rawRow(w, 'a')).not.toHaveProperty('providerConfig')
  })

  it('a new model takes the starting defaults of the catalog; the operator value wins', async () => {
    const w = await world()
    await withProviders(w)
    await w.instances.createInstance({
      id: 'q',
      name: 'Qwen',
      values: { providerId: 'prov-lan', model: 'qwen3.5-4b' },
    })
    expect(rawRow(w, 'q')?.['reasoningEffort']).toBe('off')
    expect(rawRow(w, 'q')?.['maxTokens']).toBeGreaterThan(0)
    await w.instances.createInstance({
      id: 'q2',
      name: 'Qwen high',
      values: { providerId: 'prov-lan', model: 'qwen3.5-4b', reasoningEffort: 'high' },
    })
    expect(rawRow(w, 'q2')?.['reasoningEffort']).toBe('high')
  })

  it('carries a managed model reference as modelRef, apart from the display model id', async () => {
    const w = await world()
    await withProviders(w)
    const modelRef = { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' }
    await w.instances.createInstance({
      id: 'm',
      name: 'Local',
      values: { providerId: 'prov-local', model: 'Qwen 1.5B', modelRef },
    })
    const [listed] = await w.instances.listInstances()
    expect(listed?.formValues.model).toBe('Qwen 1.5B')
    expect(listed?.formValues.modelRef).toEqual(modelRef)
    await w.instances.updateInstance({ id: 'm', values: { model: 'Qwen renamed' } })
    const [kept] = await w.instances.listInstances()
    expect(kept?.formValues.modelRef).toEqual(modelRef)
  })

  it('an update keeps what it does not name and stays on its provider', async () => {
    const w = await world()
    await withProviders(w)
    await createCloud(w)
    await w.instances.updateInstance({ id: 'a', values: { model: 'claude-y' } })
    expect(rawRow(w, 'a')).toMatchObject({
      providerId: 'prov-cloud',
      model: 'claude-y',
      temperature: 0.4,
    })
  })

  it('switches a profile off without touching its row, and deleting it leaves the provider', async () => {
    const w = await world()
    await withProviders(w)
    await createCloud(w)
    await w.instances.setInstanceEnabled({ id: 'a', enabled: false })
    expect(rawRow(w, 'a')).not.toHaveProperty('enabled')
    expect(isInstanceOn('a')).toBe(false)
    expect(rawRow(w, 'a')?.['model']).toBe('claude-x')
    await w.instances.deleteInstance({ id: 'a' })
    expect(rawRow(w, 'a')).toBeUndefined()
    expect(await w.store.providers.getById('prov-cloud')).not.toBeNull()
  })

  it('the switch flips the field profile resolution reads, and never invents a profile', async () => {
    const w = await world()
    await withProviders(w)
    await createCloud(w)
    const resolve = async () =>
      resolveProfile(await w.store.list(), [], {
        profileId: 'a',
        consumer: 'spec',
        purpose: 'text',
      })
    expect((await resolve()).ok).toBe(true)
    await w.instances.setInstanceEnabled({ id: 'a', enabled: false })
    expect((await w.store.getById('a'))?.enabled).toBe(false)
    expect((await resolve()).ok).toBe(false)
    await w.instances.setInstanceEnabled({ id: 'a', enabled: true })
    expect((await resolve()).ok).toBe(true)
    await w.instances.setInstanceEnabled({ id: 'ghost', enabled: true })
    expect(await w.store.getById('ghost')).toBeNull()
  })
})

describe('a model at home is fetched when its profile', () => {
  const create = (w: World) =>
    w.instances.createInstance({
      id: 'home',
      name: 'Home',
      values: {
        providerId: 'prov-local',
        model: 'llm-qwen2.5-1.5b-instruct-q4',
        modelRef: { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' },
      },
    })

  it('is created or changed', async () => {
    const w = await world()
    await withProviders(w)
    await create(w)
    expect(w.prepared).toEqual(['home'])
    await w.instances.updateInstance({ id: 'home', name: 'Home 2', values: {} })
    expect(w.prepared).toEqual(['home', 'home'])
  })

  it('is switched on, and not when it is switched off or said to be on again', async () => {
    const w = await world()
    await withProviders(w)
    await create(w)
    w.prepared.length = 0
    await w.instances.setInstanceEnabled({ id: 'home', enabled: false })
    expect(w.prepared).toEqual([])
    await w.instances.setInstanceEnabled({ id: 'home', enabled: true })
    await w.instances.setInstanceEnabled({ id: 'home', enabled: true })
    expect(w.prepared).toEqual(['home'])
  })
})

describe('testInstance', () => {
  async function ready(w: World) {
    await withProviders(w)
    await createCloud(w)
  }

  it('a model that answers is validated', async () => {
    const w = await world()
    await ready(w)
    expect(await w.instances.testInstance?.({ id: 'a', values: {} })).toMatchObject({
      success: true,
      status: 'validated',
      latencyMs: 7,
    })
  })

  it('a refused key is rejected, an unreachable endpoint is inconclusive', async () => {
    const refused = await world(async () => ({ ok: false, code: 'auth', message: 'bad key' }))
    await ready(refused)
    expect(await refused.instances.testInstance?.({ id: 'a', values: {} })).toMatchObject({
      success: false,
      status: 'rejected',
    })
    const down = await world(async () => ({ ok: false, code: 'unavailable', message: 'refused' }))
    await ready(down)
    expect(await down.instances.testInstance?.({ id: 'a', values: {} })).toMatchObject({
      success: false,
      status: 'inconclusive',
    })
  })

  it('a model still loading past the budget is inconclusive, named as such', async () => {
    const slow = await world(() => new Promise<LlmGenerateResult>(() => {}), 20)
    await ready(slow)
    expect(await slow.instances.testInstance?.({ id: 'a', values: {} })).toMatchObject({
      success: false,
      status: 'inconclusive',
      error: expect.stringContaining('may still be loading'),
    })
  })

  it('an unsaved profile has nothing to test', async () => {
    const { instances } = await world()
    expect(await instances.testInstance?.({ id: null, values: {} })).toMatchObject({
      success: false,
      status: 'unsupported',
    })
  })
})
