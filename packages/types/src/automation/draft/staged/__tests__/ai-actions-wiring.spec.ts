import { describe, expect, it } from 'vitest'
import { LlmGenerateResultSchema } from '../../../../capabilities/llm-shared.js'
import { type AiActionDefinition, buildAiActionsProvider } from '../ai-actions-provider.js'
import {
  AI_ACTIONS_API_NOT_READY,
  lazyAiActionsPorts,
  lazyAiActionsWiring,
  requireAiActionsApi,
} from '../ai-actions-wiring.js'
import type { AiActionsPortsApi } from '../draft-api-ports.js'
import { RecordingLogger } from './recording-logger.js'

function definition(run?: AiActionDefinition['run']): AiActionDefinition {
  return {
    descriptor: {
      id: 'x.draft',
      addonId: 'owner',
      name: 'Draft',
      description: 'Draft',
      appliesTo: ['/x'],
      requires: { llm: 'text' },
      inputKind: 'description',
      output: { entityKind: 'automation', editorRoute: '/x' },
    },
    consumer: 'bys-draft',
    run: run ?? (async () => ({ draft: null, valid: false, issues: [], steps: [] })),
  }
}

describe('lazyAiActionsWiring with the API not up yet', () => {
  const wiring = lazyAiActionsWiring({ api: () => undefined, logger: new RecordingLogger() })

  it('names the reason instead of a TypeError when a port is used', async () => {
    expect(() => requireAiActionsApi({ api: () => undefined })).toThrow(AI_ACTIONS_API_NOT_READY)
    await expect(wiring.reader.devices()).rejects.toThrow(AI_ACTIONS_API_NOT_READY)
    await expect(wiring.ports.profiles()).rejects.toThrow(AI_ACTIONS_API_NOT_READY)
  })

  it('lists the action as unknown, not unavailable, when the profile read fails', async () => {
    const logger = new RecordingLogger()
    const provider = buildAiActionsProvider([definition()], wiring.ports, logger)
    const [listed] = await provider.listActions({})
    expect(listed?.availability).toEqual({ state: 'unknown' })
    expect(logger.warnings()[0]?.extras).toEqual({ meta: { error: AI_ACTIONS_API_NOT_READY } })
  })

  it('fails a run with the readable reason when the action reads the site', async () => {
    const reading = definition(async () => {
      await wiring.reader.devices()
      return { draft: null, valid: false, issues: [], steps: [] }
    })
    const provider = buildAiActionsProvider([reading], wiring.ports, new RecordingLogger())
    await expect(
      provider.runAction({ addonId: 'owner', actionId: 'x.draft', input: { description: 'd' } }),
    ).rejects.toThrow(AI_ACTIONS_API_NOT_READY)
  })
})

describe('lazyAiActionsPorts over an API that answers', () => {
  it('reads the API on every call, so an API that comes up later is used', async () => {
    let up = false
    const api: AiActionsPortsApi = {
      integrationInstances: { listInstances: { query: async () => [] } },
      llm: {
        generate: {
          mutate: async () => LlmGenerateResultSchema.parse({ ok: false, code: 'x', message: 'm' }),
        },
      },
    }
    const ports = lazyAiActionsPorts({
      api: () => (up ? api : undefined),
      logger: new RecordingLogger(),
    })
    await expect(ports.profiles()).rejects.toThrow(AI_ACTIONS_API_NOT_READY)
    up = true
    await expect(ports.profiles()).resolves.toEqual([])
  })

  it('logs a refused model call with the consumer and the code, and passes the refusal on', async () => {
    const logger = new RecordingLogger()
    const sent: unknown[] = []
    const api: AiActionsPortsApi = {
      integrationInstances: { listInstances: { query: async () => [] } },
      llm: {
        generate: {
          mutate: async (input) => {
            sent.push(input)
            return LlmGenerateResultSchema.parse({ ok: false, code: 'no-profile', message: 'none' })
          },
        },
      },
    }
    const ports = lazyAiActionsPorts({ api: () => api, logger })
    const result = await ports.generate({ consumer: 'rule-draft', prompt: 'p' })
    expect(result.ok).toBe(false)
    // `llm` is a collection cap: without the owner's addonId the hub answers "provider not available".
    expect(sent).toEqual([{ addonId: 'ai', consumer: 'rule-draft', prompt: 'p' }])
    expect(logger.warnings()).toHaveLength(1)
    expect(logger.warnings()[0]?.extras).toEqual({
      meta: { consumer: 'rule-draft', code: 'no-profile' },
    })
  })
})
