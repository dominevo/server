/** A model at home that is not on its node yet: what whoever asked is told, and who fetches it. */
import type { AiModelPreparation, LlmGenerateResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { DefaultsStore } from '../defaults-store.js'
import type { ModelStarter } from '../engines/model-preparer.js'
import { ProfileStore } from '../profile-store.js'
import { buildLlmProvider } from '../provider.js'
import { NO_ACCOUNTS } from './support/accounts.js'
import { ALICE, makeAssistWorld, okAnswer, requestId } from './support/assist-world.js'
import { makeAiRecords } from './support/fake-records.js'
import { fakeRuntimeClient } from './support/fake-runtime.js'
import { makeProfile } from './support/profile.js'
import { putProfile, saveProfile } from './support/put-profile.js'
import { QUIET_WATCH } from './support/quiet-watch.js'

const RUNTIME = {
  nodeId: 'agent-1',
  engine: 'llama-cpp',
  model: { kind: 'catalog', catalogId: 'llm-qwen2.5-1.5b-instruct-q4' },
  contextSize: 4096,
  gpuLayers: 0,
}
const HOME = { id: 'home', kind: 'managed-local', baseUrl: undefined, runtime: RUNTIME }

const answerOf = (preparation: AiModelPreparation): LlmGenerateResult => ({
  ok: false,
  code: preparation.state === 'preparing' ? 'preparing' : 'unavailable',
  message: 'not here',
  preparation,
})
const PREPARING = answerOf({ state: 'preparing', progress: 0.3 })
const FAILED = answerOf({
  state: 'failed',
  reason: 'network',
  message: 'fetch failed',
  retryAfterMs: 5,
})

async function hub(answer: LlmGenerateResult, running = false) {
  const { records } = await makeAiRecords()
  const store = ProfileStore.of(records)
  const asked: string[] = []
  const preparer: ModelStarter = {
    prepare: (nodeId) => {
      asked.push(`prepare ${nodeId}`)
    },
    prepareProfile: ({ id, enabled }) => {
      asked.push(`profile ${id} ${enabled ? 'on' : 'off'}`)
    },
    isRunning: () => running,
  }
  const { provider, profiles } = buildLlmProvider({
    accounts: NO_ACCOUNTS,
    watch: QUIET_WATCH,
    store,
    defaults: DefaultsStore.of(records),
    client: {
      supports: () => true,
      generate: async () => okAnswer('x'),
      openStream: async () => ({ kind: 'unsupported' }),
    },
    usage: { record: async () => undefined, rollup: async () => [] },
    runtime: fakeRuntimeClient({ complete: async () => answer }).runtime,
    preparer,
  })
  return { provider, profiles, store, asked }
}

describe('llm.generate', () => {
  const ask = { consumer: 'c', prompt: 'q', profileId: 'home' }

  it('answers "preparing" with how far it is, and the hub follows the download', async () => {
    const w = await hub(PREPARING)
    await putProfile(w.store, makeProfile(HOME))
    expect(await w.provider.generate(ask)).toEqual(PREPARING)
    expect(w.asked).toEqual(['prepare agent-1'])
  })

  it('a node that failed while the hub is sending the files is still preparing', async () => {
    const w = await hub(FAILED, true)
    await putProfile(w.store, makeProfile(HOME))
    expect(await w.provider.generate(ask)).toMatchObject({ code: 'preparing' })
  })

  it('a download that failed answers its reason, and the hub starts none', async () => {
    const w = await hub(FAILED)
    await putProfile(w.store, makeProfile(HOME))
    expect(await w.provider.generate(ask)).toEqual(FAILED)
    expect(w.asked).toEqual([])
  })
})

describe('a save', () => {
  it('of the profile starts the download, without waiting for it', async () => {
    const w = await hub(PREPARING)
    await saveProfile(w.store, w.profiles, makeProfile(HOME))
    expect(w.asked).toEqual(['profile home on'])
  })

  it('of the provider starts it for each of its profiles', async () => {
    const w = await hub(PREPARING)
    await putProfile(w.store, makeProfile(HOME))
    await w.provider.saveProvider({
      addonId: 'ai',
      id: 'prov-home',
      providerType: 'managed-local',
      name: 'Home',
      providerConfig: { ...RUNTIME, model: undefined, nodeId: 'agent-2' },
    })
    expect(w.asked).toEqual(['profile home on'])
  })
})

describe('ai-assist', () => {
  const question = () => ({
    requestId: requestId(),
    acceptedReach: 'hub-local' as const,
    prompt: 'q',
    languages: ['en'],
    caller: ALICE,
  })
  const runtime = fakeRuntimeClient({ complete: async () => PREPARING }).runtime

  it('tells the person that the model is being prepared, and how far it is', async () => {
    const w = await makeAssistWorld({ profile: { ...HOME, id: 'p' }, runtime })
    expect(await w.provider.generate(question())).toEqual({
      status: 'unavailable',
      reason: 'model-preparing',
      progress: 0.3,
    })
  })
  it('asks the next model of the list meanwhile', async () => {
    const w = await makeAssistWorld({
      profile: { ...HOME, id: 'p' },
      more: [{ id: 'q', baseUrl: 'http://ollama.lan:11434/v1' }],
      runtime,
    })
    expect(await w.provider.generate(question())).toMatchObject({ status: 'done' })
  })

  it('says that a model is on its way when the next one fails too', async () => {
    const w = await makeAssistWorld({
      profile: { ...HOME, id: 'p' },
      more: [{ id: 'q', baseUrl: 'http://ollama.lan:11434/v1' }],
      runtime,
      script: () => ({ ok: false, code: 'unavailable', message: 'off' }),
    })
    expect(await w.provider.generate(question())).toMatchObject({ reason: 'model-preparing' })
  })
})
