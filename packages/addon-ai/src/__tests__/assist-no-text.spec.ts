/**
 * Nothing a person wrote, nothing an app sent for them and nothing a model answered is logged or
 * stored (planning#1520). Every string that could be text carries a sentinel here, through a
 * finished run and through every way a run ends, and the sentinel is searched for in every log
 * entry and every stored row.
 */
import type { LlmGenerateResult } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import {
  ALICE,
  type AssistWorldOptions,
  type ClientScript,
  CLOUD_PROFILE,
  makeAssistWorld,
  okAnswer,
  requestId,
  storedText,
  untilAborted,
} from './support/assist-world.js'

const S = {
  prompt: 'SENTINEL-PROMPT-7f3a',
  instructions: 'SENTINEL-INSTRUCTIONS-91bc',
  answer: 'SENTINEL-ANSWER-55de',
  vendor: 'SENTINEL-VENDOR-MESSAGE-02aa',
  context: 'SENTINEL-CONTEXT-c4c4',
  text: 'SENTINEL-TEXT-e1e1',
  thrown: 'SENTINEL-THROWN-0b0b',
} as const
const SENTINELS = Object.values(S)

function gen(overrides: Record<string, unknown> = {}) {
  return {
    requestId: requestId(),
    acceptedReach: 'hub-local' as const,
    prompt: `Please fix ${S.prompt}`,
    instructions: `Be brief ${S.instructions}`,
    languages: ['en'],
    appId: 'notes',
    caller: ALICE,
    ...overrides,
  }
}

function tr(overrides: Record<string, unknown> = {}) {
  return {
    requestId: requestId(),
    acceptedReach: 'hub-local' as const,
    texts: [`one ${S.text}`, 'two'],
    from: 'en',
    to: 'it',
    context: `about ${S.context}`,
    caller: ALICE,
    ...overrides,
  }
}

const err = (code: 'refusal' | 'timeout' | 'bad-request' | 'adapter-error'): LlmGenerateResult => ({
  ok: false,
  code,
  message: `the service said: ${S.vendor} ${S.prompt}`,
})

const SCHEMA = {
  type: 'object' as const,
  properties: { title: { type: 'string' as const, maxLength: 5 } },
}

interface Case {
  readonly name: string
  readonly options?: AssistWorldOptions
  readonly script?: ClientScript
  readonly expected: string
  readonly run?: 'generate' | 'structured' | 'translate' | 'cancelled'
  readonly input?: Record<string, unknown>
}

const CASES: readonly Case[] = [
  { name: 'done', script: () => okAnswer(`fixed ${S.answer}`), expected: 'done' },
  { name: 'refused', script: () => err('refusal'), expected: 'refused' },
  { name: 'timeout', script: () => err('timeout'), expected: 'error' },
  { name: 'bad request', script: () => err('bad-request'), expected: 'error' },
  { name: 'adapter error', script: () => err('adapter-error'), expected: 'error' },
  {
    name: 'transport throws',
    script: () => {
      throw new Error(`${S.thrown} ${S.prompt}`)
    },
    expected: 'error',
  },
  {
    name: 'value that never fits',
    run: 'structured',
    script: () => okAnswer(`{"title":"${S.answer}"}`),
    expected: 'invalid-output',
  },
  {
    name: 'value that fits',
    run: 'structured',
    script: () => okAnswer('{"title":"ok"}'),
    expected: 'done',
  },
  {
    name: 'translation',
    run: 'translate',
    script: () => okAnswer(JSON.stringify({ translations: [S.answer, 'due'] })),
    expected: 'done',
  },
  {
    name: 'translation of the wrong count',
    run: 'translate',
    script: () => okAnswer(JSON.stringify({ translations: [S.answer] })),
    expected: 'invalid-output',
  },
  { name: 'cancelled', run: 'cancelled', script: untilAborted, expected: 'cancelled' },
  { name: 'not configured', options: { profile: null }, expected: 'unavailable' },
  { name: 'cloud refused', options: { profile: CLOUD_PROFILE }, expected: 'unavailable' },
  {
    name: 'consent needed',
    options: { profile: CLOUD_PROFILE, policy: { allowCloud: true } },
    expected: 'consent-needed',
  },
  {
    name: 'too long',
    options: { policy: { maxInputChars: 200 } },
    expected: 'too-long',
    input: { prompt: `${S.prompt} ${'a'.repeat(300)}` },
  },
  { name: 'policy unreadable', options: { failPolicyRead: () => true }, expected: 'error' },
]

describe('ai-assist: no text in any log line or stored row', () => {
  it.each(CASES)('$name', async (c) => {
    const w = await makeAssistWorld({ ...c.options, ...(c.script ? { script: c.script } : {}) })
    let status: string
    if (c.run === 'translate') {
      status = (await w.provider.translate(tr(c.input))).status
    } else if (c.run === 'structured') {
      status = (await w.provider.generate(gen({ schema: SCHEMA, ...c.input }))).status
    } else if (c.run === 'cancelled') {
      const id = requestId()
      const pending = w.provider.generate(gen({ requestId: id }))
      await vi.waitFor(() => expect(w.calls).toHaveLength(1))
      await w.provider.cancel({ requestId: id, caller: ALICE })
      status = (await pending).status
    } else {
      status = (await w.provider.generate(gen(c.input))).status
    }
    expect(status).toBe(c.expected)
    await w.provider.getAvailability({ caller: ALICE })
    await w.provider.getPeopleUsage({})

    // A run that ended without a result said so, by ids and codes.
    if (c.expected !== 'done') expect(w.logs.length).toBeGreaterThan(0)
    const logged = JSON.stringify(w.logs)
    const stored = storedText(w.world)
    for (const sentinel of SENTINELS) {
      expect(logged).not.toContain(sentinel)
      expect(stored).not.toContain(sentinel)
    }
  })

  it('the sentinels do reach the model, so the search above is not vacuous', async () => {
    const w = await makeAssistWorld()
    await w.provider.generate(gen())
    expect(w.calls[0]?.prompt).toContain(S.prompt)
    expect(w.calls[0]?.prompt).toContain(S.instructions)
  })
})
