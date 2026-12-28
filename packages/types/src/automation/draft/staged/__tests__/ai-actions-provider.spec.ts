import { describe, expect, it } from 'vitest'
import {
  type IntegrationInstance,
  IntegrationInstanceSchema,
} from '../../../../capabilities/integration-instances.cap.js'
import {
  type LlmGenerateBaseInput,
  LlmGenerateResultSchema,
} from '../../../../capabilities/llm-shared.js'
import {
  type AiActionDefinition,
  type AiActionsPorts,
  buildAiActionsProvider,
} from '../ai-actions-provider.js'
import type { AiProfileFacts } from '../ai-availability.js'
import {
  type DraftSiteReader,
  DraftSiteUnavailableError,
  llmProfileFactsOf,
  readDraftSite,
} from '../draft-site-reader.js'
import { STAGE_SAMPLING } from '../stage-runner.js'
import { RecordingLogger } from './recording-logger.js'

const GOOD: AiProfileFacts = [{ enabled: true, hasModel: true, supportsVision: false }]

function definition(): AiActionDefinition {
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
    run: async ({ description, generate }) => {
      const reply = await generate({
        system: 's',
        prompt: description,
        jsonSchema: { type: 'object' },
        ...STAGE_SAMPLING,
      })
      return {
        draft: { said: reply.ok ? reply.text : reply.message },
        valid: reply.ok,
        issues: [],
        steps: [],
      }
    },
  }
}

function ports(facts: () => Promise<AiProfileFacts>, seen: LlmGenerateBaseInput[]): AiActionsPorts {
  return {
    profiles: facts,
    generate: async (input) => {
      seen.push(input)
      return LlmGenerateResultSchema.parse({
        ok: true,
        text: '{"a":1}',
        model: 'm',
        usage: { inputTokens: 1, outputTokens: 1 },
        truncated: false,
        latencyMs: 1,
      })
    },
  }
}

describe('buildAiActionsProvider', () => {
  it('lists unknown when the profile read does not answer, never unavailable (D315)', async () => {
    const provider = buildAiActionsProvider(
      [definition()],
      ports(() => Promise.reject(new Error('down')), []),
      new RecordingLogger(),
    )
    const [listed] = await provider.listActions({})
    expect(listed?.availability).toEqual({ state: 'unknown' })
  })

  it('says in the log that the profile read failed, and why, while still answering unknown', async () => {
    const logger = new RecordingLogger()
    const provider = buildAiActionsProvider(
      [definition()],
      ports(() => Promise.reject(new Error('down')), []),
      logger,
    )
    await provider.listActions({})
    expect(logger.warnings()).toHaveLength(1)
    expect(logger.warnings()[0]?.message).toContain('LLM profile read failed')
    expect(logger.warnings()[0]?.extras).toEqual({ meta: { error: 'down' } })
  })

  it('lists unavailable with a reason when answered with no profile, available when usable', async () => {
    const none = buildAiActionsProvider(
      [definition()],
      ports(async () => [], []),
      new RecordingLogger(),
    )
    expect((await none.listActions({}))[0]?.availability).toEqual({
      state: 'unavailable',
      reason: 'no-llm-profile',
    })
    const ok = buildAiActionsProvider(
      [definition()],
      ports(async () => GOOD, []),
      new RecordingLogger(),
    )
    expect((await ok.listActions({}))[0]?.availability).toEqual({ state: 'available' })
  })

  it('refuses an unavailable action and an action it does not own', async () => {
    const seen: LlmGenerateBaseInput[] = []
    const provider = buildAiActionsProvider(
      [definition()],
      ports(async () => [], seen),
      new RecordingLogger(),
    )
    await expect(
      provider.runAction({ addonId: 'owner', actionId: 'x.draft', input: { description: 'd' } }),
    ).rejects.toThrow(/unavailable/)
    await expect(
      provider.runAction({ addonId: 'owner', actionId: 'nope', input: { description: 'd' } }),
    ).rejects.toThrow(/no action/)
    expect(seen).toHaveLength(0)
  })

  it('tries an unknown action anyway, with the consumer, profile and bounded sampling', async () => {
    const seen: LlmGenerateBaseInput[] = []
    const provider = buildAiActionsProvider(
      [definition()],
      ports(() => Promise.reject(new Error('down')), seen),
      new RecordingLogger(),
    )
    const result = await provider.runAction({
      addonId: 'owner',
      actionId: 'x.draft',
      input: { description: 'hello' },
      profileId: 'p1',
    })
    expect(result.valid).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      consumer: 'bys-draft',
      profileId: 'p1',
      reasoningEffort: 'off',
    })
    expect(seen[0]?.temperature).toBeLessThanOrEqual(0.2)
  })
})

describe('readDraftSite', () => {
  const reader = (disabled: boolean): DraftSiteReader => ({
    clock: async () => ({ timeZone: 'Europe/Rome', location: null }),
    devices: async () => [
      { id: 1, name: 'Cam', type: 'camera', room: 'Yard', addonId: 'a', stableId: 's1', disabled },
      {
        id: 2,
        name: 'Off',
        type: 'light',
        room: null,
        addonId: 'a',
        stableId: 's2',
        disabled: true,
      },
    ],
    bindings: async () => [{ deviceId: 1, capNames: ['motion-sensor'] }],
    rooms: async () => ['Yard'],
    zones: async () => [{ id: 'z-1', name: 'Gate' }],
    actions: async () => [],
  })

  it('skips disabled devices, carries caps and zones, and maps zone names to ids', async () => {
    const { site, zoneIds } = await readDraftSite(reader(false))
    expect(site.devices.map((d) => d.id)).toEqual([1])
    expect(site.devices[0]?.caps).toEqual(['motion-sensor'])
    expect(site.devices[0]?.zones).toEqual(['Gate'])
    expect(zoneIds).toEqual({ Gate: 'z-1' })
  })

  it('refuses a site with no enabled device instead of drafting against nothing', async () => {
    await expect(readDraftSite(reader(true))).rejects.toBeInstanceOf(DraftSiteUnavailableError)
  })
})

describe('llmProfileFactsOf', () => {
  it('reads enabled, model and vision from the instance form values', () => {
    const instance = (values: Record<string, unknown>, enabled?: boolean): IntegrationInstance =>
      IntegrationInstanceSchema.parse({
        id: 'i',
        name: 'n',
        configured: true,
        kind: 'k',
        formValues: values,
        ...(enabled === undefined ? {} : { enabled }),
      })
    const facts = llmProfileFactsOf([
      instance({
        model: 'm',
        abilities: [{ ability: 'pictures', origin: 'table', on: true, test: null }],
      }),
      instance({ model: '' }, false),
    ])
    expect(facts).toEqual([
      { enabled: true, hasModel: true, supportsVision: true },
      { enabled: false, hasModel: false, supportsVision: false },
    ])
  })
})
