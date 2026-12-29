/**
 * The addon as the hub boots it: what `assembleAi` cannot show, because this class wires it. The
 * two streamed routes, the port to the alert centre, and the look at the defaults that comes when
 * the registry has said which profiles are on.
 */
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  type AddonContext,
  type AddonDataPlaneServeOptions,
  AI_ASSIST_FEATURE,
  type AiModelPreparation,
  type Alert,
  clearInstanceSwitches,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AiAddon } from '../addon.js'
import { type FakeRecords, makeAiRecords } from './support/fake-records.js'
import { makeTestLogger } from './support/logger.js'
import { TEXT_ONLY } from './support/profile.js'

/** Only the members this boot reads are there; checked at run time, so no cast is needed. */
function isAddonContext(value: object): value is AddonContext {
  return ['id', 'logger', 'eventBus', 'settings', 'api', 'records'].every((key) => key in value)
}

interface AlertPatch {
  readonly alertId: string
  readonly patch: Partial<Alert>
}

interface Hub {
  readonly world: FakeRecords
  readonly served: AddonDataPlaneServeOptions[]
  readonly emitted: Alert[]
  readonly updated: AlertPatch[]
  readonly addon: AiAddon
  readonly ask: () => Promise<void>
  /** An administrator installs a built-in model on `agent-1`. */
  readonly installOnAgent: () => Promise<unknown>
  /** What of the hub and of the node was asked for that. */
  readonly modelCalls: string[]
}

/** What a node answers that cannot reach the address of a model. */
const NO_NETWORK: AiModelPreparation = {
  state: 'failed',
  reason: 'network',
  message: 'fetch failed',
  retryAfterMs: 60_000,
}

const booted: AiAddon[] = []
let dataDir: string

async function boot(world: FakeRecords, enabled: boolean): Promise<Hub> {
  const served: AddonDataPlaneServeOptions[] = []
  const emitted: Alert[] = []
  const updated: AlertPatch[] = []
  const modelCalls: string[] = []
  const ctx = {
    id: 'ai',
    logger: makeTestLogger(),
    eventBus: { emit: () => {}, subscribe: () => () => {} },
    addonConfig: {},
    dataDir,
    nodeDataDir: dataDir,
    kernel: { localNodeId: 'hub' },
    settings: {
      readAddonStore: async () => ({}),
      writeAddonStore: async () => {},
      readDeviceStore: async () => ({}),
      writeDeviceStore: async () => {},
      getSection: async () => ({}),
      setSection: async () => {},
    },
    records: world.records,
    secrets: world.keychain.access,
    dataPlane: {
      serve: async (options: AddonDataPlaneServeOptions) => {
        served.push(options)
        return { dispose: async () => {} }
      },
    },
    api: {
      integrations: {
        listByAddon: { query: async () => [{ id: 'p', enabled }] },
        adoptInstanceRows: { mutate: async () => ({}) },
      },
      alerts: {
        emit: { mutate: async (alert: Alert) => void emitted.push(alert) },
        update: { mutate: async (input: AlertPatch) => void updated.push(input) },
      },
      aiEngineRuntime: {
        installModel: {
          mutate: async () => {
            modelCalls.push('node installs')
            return NO_NETWORK
          },
        },
        modelState: { query: async () => ({ state: 'ready' }) },
        listLocalModels: { query: async () => [] },
      },
      modelDistributor: {
        distributeModel: {
          mutate: async () => {
            modelCalls.push('hub sends')
            return { ok: true, sha256: '', bytes: 0, path: '' }
          },
        },
      },
    },
  }
  if (!isAddonContext(ctx)) throw new Error('the context lacks a member the addon needs')
  const addon = new AiAddon()
  booted.push(addon)
  const result = await addon.initialize(ctx)
  const providers = result === undefined ? [] : Array.isArray(result) ? result : result.providers
  const providerOf = (name: string) => providers?.find((r) => r.capability.name === name)?.provider
  const llm = providerOf('llm')
  const engines = providerOf('ai-engines')
  return {
    world,
    served,
    emitted,
    updated,
    addon,
    ask: async () => {
      if (typeof llm !== 'object' || llm === null || !('generate' in llm)) throw new Error('no llm')
      if (typeof llm.generate !== 'function') throw new Error('no llm')
      await llm.generate({ consumer: 'a-feature', prompt: 'q' })
    },
    modelCalls,
    installOnAgent: async () => {
      if (typeof engines !== 'object' || engines === null || !('installModel' in engines)) {
        throw new Error('no ai-engines')
      }
      if (typeof engines.installModel !== 'function') throw new Error('no ai-engines')
      return engines.installModel({
        targetNodeId: 'agent-1',
        model: { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' },
      })
    },
  }
}

/** A text default on a profile whose switch the registry holds. */
async function withDefault(): Promise<FakeRecords> {
  const world = await makeAiRecords()
  const connection = { baseUrl: 'http://127.0.0.1:9/v1' }
  world.seed('llm-providers', {
    id: 'prov',
    data: { providerType: 'lmstudio', name: 'Desk', providerConfig: connection },
  })
  world.seed('llm-profiles', {
    id: 'p',
    data: { name: 'Desk', addonId: 'ai', model: 'm', abilities: TEXT_ONLY, providerId: 'prov' },
  })
  world.seed('llm-defaults', {
    id: 'purpose:text',
    data: { selector: { purpose: 'text' }, profileId: 'p' },
  })
  return world
}

beforeEach(async () => {
  clearInstanceSwitches()
  dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ai-boot-'))
})
afterEach(async () => {
  for (const addon of booted.splice(0)) await addon.shutdown()
  clearInstanceSwitches()
  await fsp.rm(dataDir, { recursive: true, force: true })
})

describe('the AI addon on the hub', () => {
  it('serves the chat of people behind their feature, and the test chat', async () => {
    const hub = await boot(await makeAiRecords(), true)
    expect(hub.served.map(({ prefix, access, feature }) => ({ prefix, access, feature }))).toEqual([
      { prefix: 'test-chat', access: 'authenticated', feature: undefined },
      { prefix: 'chat', access: 'authenticated', feature: AI_ASSIST_FEATURE },
    ])
  })

  it('a node that cannot download a model fails with its reason: the hub sends it nothing', async () => {
    const hub = await boot(await makeAiRecords(), true)
    expect(await hub.installOnAgent()).toEqual(NO_NETWORK)
    expect(hub.modelCalls).toEqual(['node installs'])
  })

  it('tells the alert centre of a broken default, and closes that alert once a boot finds it repaired', async () => {
    const world = await withDefault()
    const first = await boot(world, false)
    await first.ask()
    await vi.waitFor(() =>
      expect(first.emitted).toEqual([
        expect.objectContaining({ id: 'ai-default-broken:purpose:text', status: 'active' }),
      ]),
    )
    expect(first.updated).toEqual([])
    await first.addon.shutdown()

    // Switched on while the addon was down: nobody tells it, and nobody asks a model.
    clearInstanceSwitches()
    const second = await boot(world, true)
    await vi.waitFor(() =>
      expect(second.updated).toEqual([
        {
          alertId: 'ai-default-broken:purpose:text',
          patch: { status: 'completed', updatedAt: expect.any(Number) },
        },
      ]),
    )
    expect(second.emitted).toEqual([])
  })
})
