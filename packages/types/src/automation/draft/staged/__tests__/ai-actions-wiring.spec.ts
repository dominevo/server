import { describe, expect, it } from 'vitest'
import type { AddonApi } from '../../../../generated/addon-api.js'
import type { IScopedLogger } from '../../../../interfaces/logging.js'
import { buildAiActionsProvider, type AiActionDefinition } from '../ai-actions-provider.js'
import {
  AI_ACTIONS_API_NOT_READY,
  lazyAiActionsWiring,
  requireAiActionsApi,
} from '../ai-actions-wiring.js'

interface Warning {
  readonly message: string
  readonly meta: unknown
}

/** Test doubles below cross a documented type boundary: only the members the helper reads exist.
 */
/** A logger that records `warn`; every other method is a no-op. */
function recordingLogger(warnings: Warning[]): IScopedLogger {
  const noop = (): void => undefined
  return {
    debug: noop,
    info: noop,
    error: noop,
    child: () => recordingLogger(warnings),
    warn: (message: string, extra?: { readonly meta?: unknown }) => {
      warnings.push({ message, meta: extra?.meta })
    },
  } as unknown as IScopedLogger
}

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
  const wiring = lazyAiActionsWiring({ api: () => undefined, logger: recordingLogger([]) })

  it('names the reason instead of a TypeError when a port is used', async () => {
    expect(() => requireAiActionsApi({ api: () => undefined })).toThrow(AI_ACTIONS_API_NOT_READY)
    await expect(wiring.reader.devices()).rejects.toThrow(AI_ACTIONS_API_NOT_READY)
    await expect(wiring.ports.profiles()).rejects.toThrow(AI_ACTIONS_API_NOT_READY)
  })

  it('lists the action as unknown, not unavailable, when the profile read fails', async () => {
    const provider = buildAiActionsProvider([definition()], wiring.ports)
    const [listed] = await provider.listActions({})
    expect(listed?.availability).toEqual({ state: 'unknown' })
  })

  it('fails a run with the readable reason when the action reads the site', async () => {
    const reading = definition(async () => {
      await wiring.reader.devices()
      return { draft: null, valid: false, issues: [], steps: [] }
    })
    const provider = buildAiActionsProvider([reading], wiring.ports)
    await expect(
      provider.runAction({ addonId: 'owner', actionId: 'x.draft', input: { description: 'd' } }),
    ).rejects.toThrow(AI_ACTIONS_API_NOT_READY)
  })
})

describe('lazyAiActionsWiring over an API that answers', () => {
  it('reads the API on every call, so an API that comes up later is used', async () => {
    let up = false
    const api = {
      integrationInstances: { listInstances: { query: async () => [] } },
    } as unknown as AddonApi
    const wiring = lazyAiActionsWiring({
      api: () => (up ? api : undefined),
      logger: recordingLogger([]),
    })
    await expect(wiring.ports.profiles()).rejects.toThrow(AI_ACTIONS_API_NOT_READY)
    up = true
    await expect(wiring.ports.profiles()).resolves.toEqual([])
  })

  it('logs a refused model call with the consumer and the code, and passes the refusal on', async () => {
    const warnings: Warning[] = []
    const sent: unknown[] = []
    const api = {
      llm: {
        generate: {
          mutate: async (input: unknown) => {
            sent.push(input)
            return { ok: false, code: 'no-profile', message: 'none' }
          },
        },
      },
    } as unknown as AddonApi
    const wiring = lazyAiActionsWiring({ api: () => api, logger: recordingLogger(warnings) })
    const result = await wiring.ports.generate({ consumer: 'rule-draft', prompt: 'p' })
    expect(result.ok).toBe(false)
    // `llm` is a collection cap: without the owner's addonId the hub answers "provider not available".
    expect(sent).toEqual([{ addonId: 'ai', consumer: 'rule-draft', prompt: 'p' }])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.meta).toEqual({ consumer: 'rule-draft', code: 'no-profile' })
  })
})
