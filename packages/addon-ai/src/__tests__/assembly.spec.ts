import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  AI_ASSIST_FEATURE,
  AI_ASSIST_POLICY_DEFAULTS,
  beginHydration,
  clearInstanceSwitches,
  type IAiAssistProvider,
  recordInstanceSwitch,
  settleHydration,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assembleAi } from '../assembly.js'
import type { LlmCallRequest, LlmClient } from '../client/llm-client.js'
import { ProfileStore, SEED_PROFILE_ID } from '../profile-store.js'
import { aiRecordKinds } from '../record-kinds.js'
import { LlamaSupervisor } from '../runtime/llama-supervisor.js'
import { roomsOf } from './support/node-models.js'
import { makeAiRecords } from './support/fake-records.js'
import { makeTestLogger } from './support/logger.js'
import { makeProfile, SEES, TEXT_ONLY } from './support/profile.js'
import { putProfile } from './support/put-profile.js'

let modelsDir: string
beforeEach(async () => {
  modelsDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ai-assembly-'))
})
afterEach(async () => {
  await fsp.rm(modelsDir, { recursive: true, force: true })
})

function makeSupervisor(): LlamaSupervisor {
  return new LlamaSupervisor({ logger: makeTestLogger(), pickPort: async () => 18080 })
}

function baseDeps(isHub: boolean) {
  return {
    nodeId: isHub ? 'hub' : 'agent-1',
    isHub,
    logger: makeTestLogger(),
    modelsDir,
    rooms: roomsOf(500_000_000_000),
    supervisor: makeSupervisor(),
    ensureEngine: async () => '/bin/llama-server',
    availableRamBytes: async () => null,
  }
}

const DESK = {
  providerType: 'lmstudio',
  name: 'Desk',
  providerConfig: { baseUrl: 'http://llm.lan:1234/v1' },
}
const deskProfile = (sees: boolean) => ({
  name: 'Desk',
  addonId: 'ai',
  model: 'm',
  abilities: sees ? SEES : TEXT_ONLY,
  providerId: 'prov',
})

function isAiAssist(value: unknown): value is IAiAssistProvider {
  return typeof value === 'object' && value !== null && 'getAvailability' in value
}

describe('assembleAi', () => {
  it('an agent registers ONLY ai-engine-runtime', async () => {
    const assembly = await assembleAi(baseDeps(false))
    expect(assembly.registrations.map((r) => r.capability.name)).toEqual(['ai-engine-runtime'])
    expect(assembly.llmProvider).toBeUndefined()
  })

  it('the hub registers ai-engine-runtime, ai-engines, llm and the people surface, and seeds the template', async () => {
    const world = await makeAiRecords()
    const assembly = await assembleAi({
      ...baseDeps(true),
      records: world.records,
      secrets: world.keychain.access,
    })
    expect(assembly.registrations.map((r) => r.capability.name).sort()).toEqual([
      'ai-assist',
      'ai-engine-runtime',
      'ai-engines',
      'integration-instances',
      'llm',
      'node-removal-hook',
    ])
    expect(assembly.llmProvider).toBeDefined()
    const rows = await ProfileStore.of(world.records).list()
    expect(rows.map((r) => r.id)).toContain(SEED_PROFILE_ID)
  })

  it('the hub moves plain header values to the keychain before it serves a provider', async () => {
    const world = await makeAiRecords()
    world.seed('llm-providers', {
      id: 'prov-old',
      data: {
        providerType: 'openai-compatible',
        name: 'Gateway',
        providerConfig: {
          baseUrl: 'https://llm.example.com/v1',
          extraHeaders: [{ name: 'X-Gateway', value: 'fake-gateway-token' }],
        },
      },
    })
    await assembleAi({ ...baseDeps(true), records: world.records, secrets: world.keychain.access })
    const stored = JSON.stringify(world.tables.get('llm-providers')?.get('prov-old')?.data)
    expect(stored).toContain('X-Gateway')
    expect(stored).not.toContain('fake-gateway-token')
    expect([...world.keychain.values.values()]).toEqual(['fake-gateway-token'])
  })

  it('the hub links a profile without a provider at the start, and tells the alert centre of a broken default', async () => {
    const world = await makeAiRecords()
    const connection = { baseUrl: 'http://llm.lan:1234/v1' }
    world.seed('llm-providers', {
      id: 'prov',
      data: { providerType: 'lmstudio', name: 'Desk', providerConfig: connection },
    })
    const legacy = { name: 'Old', addonId: 'ai', model: 'm', abilities: TEXT_ONLY }
    world.seed('llm-profiles', {
      id: 'old',
      data: { ...legacy, kind: 'openai-compatible', providerConfig: connection },
    })
    world.seed('llm-defaults', {
      id: 'purpose:text',
      data: { selector: { purpose: 'text' }, profileId: 'gone' },
    })
    const alerts: string[] = []
    const assembly = await assembleAi({
      ...baseDeps(true),
      records: world.records,
      secrets: world.keychain.access,
      alerts: { emit: async (alert) => void alerts.push(alert.id), complete: async () => {} },
    })
    expect(await assembly.store?.getById('old')).toMatchObject({ providerId: 'prov' })
    await assembly.llmProvider?.generate({ consumer: 'a-feature', prompt: 'q' })
    await vi.waitFor(() => expect(alerts).toEqual(['ai-default-broken:purpose:text']))
  })

  it('no alert is raised while the registry has not said which profiles are on', async () => {
    clearInstanceSwitches()
    beginHydration('ai')
    try {
      const world = await makeAiRecords()
      world.seed('llm-providers', { id: 'prov', data: DESK })
      world.seed('llm-profiles', { id: 'p', data: deskProfile(false) })
      world.seed('llm-defaults', {
        id: 'purpose:text',
        data: { selector: { purpose: 'text' }, profileId: 'p' },
      })
      const alerts: string[] = []
      const assembly = await assembleAi({
        ...baseDeps(true),
        records: world.records,
        secrets: world.keychain.access,
        alerts: { emit: async (alert) => void alerts.push(alert.id), complete: async () => {} },
      })
      const ask = () => assembly.llmProvider?.generate({ consumer: 'a-feature', prompt: 'q' })
      expect(await ask()).toMatchObject({ code: 'no-profile' })
      // The look at the defaults runs beside the call; nothing tells when it found nothing.
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(alerts).toEqual([])
      // Same profile, now known to be off: the second call is what raises it.
      settleHydration('ai')
      recordInstanceSwitch('p', false)
      await ask()
      await vi.waitFor(() => expect(alerts).toHaveLength(1))
    } finally {
      clearInstanceSwitches()
    }
  })

  it.each([
    true,
    false,
  ])('the model that sees pictures is offered for them, wherever it is in the list: %s', async (sees) => {
    const world = await makeAiRecords()
    world.seed('llm-providers', { id: 'prov', data: DESK })
    world.seed('llm-profiles', { id: 'p', data: deskProfile(false) })
    world.seed('llm-profiles', { id: 'other', data: deskProfile(sees) })
    const assembly = await assembleAi({
      ...baseDeps(true),
      records: world.records,
      secrets: world.keychain.access,
    })
    const provider = assembly.registrations.find((r) => r.capability.name === 'ai-assist')?.provider
    if (!isAiAssist(provider)) throw new Error('ai-assist is not registered')
    await provider.setPolicy({
      ...AI_ASSIST_POLICY_DEFAULTS,
      automatic: { chat: ['ai:p', 'ai:other'] },
      revision: (await provider.getPolicy({})).revision,
      onlineDestinations: {},
    })
    const read = await provider.getAvailability({
      caller: { userId: 'alice', isAdmin: false, features: [AI_ASSIST_FEATURE] },
    })
    const chat = read.state === 'available' ? read.chat : undefined
    expect(chat?.text).toHaveLength(2)
    expect(chat?.images?.destinationId).toBe(sees ? chat?.text[1]?.destinationId : undefined)
    const looking = chat?.models?.find(({ images }) => images !== null)
    expect(chat?.images?.label).toBe(looking?.label)
    expect(chat?.images?.label).toBe(sees ? deskProfile(true).name : undefined)
    expect(chat?.imagesUnavailable).toBe(sees ? undefined : 'no-vision-model')
  })

  it('everything the hub sends online is metered: its own calls and the test chat', async () => {
    const world = await makeAiRecords()
    const before = ProfileStore.of(world.records)
    const online = makeProfile({ id: 'cloud', baseUrl: 'https://api.example.com/v1' })
    await putProfile(before, online)
    await putProfile(before, makeProfile({ id: 'home', baseUrl: 'http://llm.lan:1234/v1' }))
    const metered: string[] = []
    const note = ({ profile, meter }: LlmCallRequest): void => {
      if (meter !== undefined) metered.push(profile.id)
    }
    const client: LlmClient = {
      supports: () => true,
      generate: async (request) => {
        note(request)
        return { ok: false, code: 'unavailable', message: 'off' }
      },
      openStream: async (request) => {
        note(request)
        return { kind: 'unsupported' }
      },
    }
    const assembly = await assembleAi({
      ...baseDeps(true),
      records: world.records,
      secrets: world.keychain.access,
      client,
    })
    for (const profileId of ['cloud', 'home']) {
      await assembly.llmProvider?.generate({ consumer: 'x', prompt: 'hello', profileId })
      const profile = await assembly.store?.getById(profileId)
      if (profile === null || profile === undefined) throw new Error('not stored')
      await assembly.client?.openStream(
        { profile, prompt: 'hello', signal: new AbortController().signal },
        { connectTimeoutMs: 1, firstTokenTimeoutMs: 1 },
      )
    }
    expect(metered).toEqual(['cloud', 'cloud'])
  })

  it('the hub refuses to assemble without ctx.records', async () => {
    await expect(assembleAi(baseDeps(true))).rejects.toThrow(/needs ctx.records/)
  })

  it('an agent assembles without records (it keeps no AI state)', async () => {
    const assembly = await assembleAi(baseDeps(false))
    expect(assembly.store).toBeUndefined()
    expect(assembly.usage).toBeUndefined()
  })

  it('the usage kind ages out on the engine TTL, not on an addon sweep', () => {
    expect(aiRecordKinds.usage.declaration.retention).toEqual({
      ttlMs: 90 * 24 * 60 * 60 * 1000,
      from: 'at',
    })
    expect(aiRecordKinds.usage.declaration.at).toBe('required')
  })
})

describe('assembleAi — Apple Foundation Models', () => {
  it('every node exposes the Apple backend it was handed through ai-engine-runtime', async () => {
    const assembly = await assembleAi({
      ...baseDeps(false),
      apple: {
        availability: () => ({ state: 'unsupported-platform', platform: 'linux' }),
        complete: async () => ({ ok: false, code: 'unavailable', message: 'linux' }),
      },
    })
    expect(await assembly.runtimeProvider.appleAvailability({})).toEqual({
      state: 'unsupported-platform',
      platform: 'linux',
    })
  })

  it('a node assembled without one says unknown, not unavailable', async () => {
    const assembly = await assembleAi(baseDeps(false))
    expect(await assembly.runtimeProvider.appleAvailability({})).toMatchObject({ state: 'unknown' })
  })
})
