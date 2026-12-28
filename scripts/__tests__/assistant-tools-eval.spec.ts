/**
 * The function benchmark (planning#1665) with a scripted model: a score that every model reaches
 * says nothing, so each way of being wrong is played here and must cost exactly its own column.
 *
 * Disarm checks: `argumentsFit` always true; `holds` always true; `judge` looking at any call and not the first; the
 * names that do not exist taken from the loop's own list and not from the model's calls.
 */
import { describe, expect, it } from 'vitest'
import type { StreamChunk } from '../../packages/addon-ai/src/stream/model-stream.ts'
import type { LlmFunctionCall } from '../../packages/addon-ai/src/stream/model-stream.ts'
import { LlmProfileSchema } from '../../packages/types/src/capabilities/llm.cap.ts'
import {
  type AskedCall,
  type BenchedModel,
  GOOD_FROM,
  lightTools,
  loadCases,
  renderMarkdown,
  runEval,
  type ToolCase,
} from '../eval/assistant-tools/lib.mts'

const profile = LlmProfileSchema.parse({
  id: 'p',
  name: 'scripted',
  kind: 'openai-compatible',
  addonId: 'ai',
  enabled: true,
  model: 'scripted',
  abilities: [{ ability: 'chat', origin: 'table', on: true, test: null }],
  providerConfig: { baseUrl: 'http://model.lan/v1' },
})

const cases = loadCases()
const caseOf = (question: string): ToolCase => {
  const found = cases.find((one) => one.question === question)
  if (found === undefined) throw new Error('no such question')
  return found
}

/** A model that asks what `choose` says and then answers with a sentence. */
function scripted(choose: (target: ToolCase) => readonly AskedCall[]): BenchedModel & {
  readonly readBack: string[]
} {
  let made = 0
  const readBack: string[] = []
  return {
    profile,
    readBack,
    people: {
      stream: async (request) => {
        const asked: LlmFunctionCall[] =
          (request.steps ?? []).length > 0
            ? []
            : choose(caseOf(request.prompt)).map(({ tool, input }) => {
                made += 1
                return { id: `c${made}`, name: tool, input }
              })
        for (const step of request.steps ?? []) readBack.push(...step.results.map((r) => r.text))
        return {
          kind: 'open',
          chunks: (async function* (): AsyncGenerator<StreamChunk> {
            if (asked.length > 0) yield { kind: 'calls', calls: asked, replay: { messages: [] } }
            else yield { kind: 'token', text: 'Ecco.' }
            yield { kind: 'end', inputTokens: 100, outputTokens: 10, truncated: false }
          })(),
        }
      },
    },
  }
}

const right = (target: ToolCase): readonly AskedCall[] =>
  target.expect.slice(0, 1).map((one) => ({
    tool: one.tool,
    input: Object.fromEntries(Object.entries(one.arguments).map(([key, [value]]) => [key, value])),
  }))

describe('the questions', () => {
  it('are as many in both languages, and reach every function that exists and no other', () => {
    expect(cases).toHaveLength(42)
    expect(new Set(cases.map((one) => one.id)).size).toBe(42)
    for (const lang of ['it', 'en']) {
      expect(cases.filter((one) => one.lang === lang)).toHaveLength(21)
      // One where the person is asked back, or told to do it by hand.
      expect(cases.some((one) => one.lang === lang && one.mayAsk)).toBe(true)
      expect(cases.some((one) => one.lang === lang && one.expect.length === 0)).toBe(true)
    }
    const asked = new Set(cases.flatMap((one) => one.expect.map(({ tool }) => tool)))
    expect([...asked].sort()).toEqual(
      lightTools()
        .map(({ entry }) => entry.tool)
        .sort(),
    )
  })

  it('expect only arguments the functions take', () => {
    const byName = new Map(lightTools().map((tool) => [tool.entry.tool, tool]))
    for (const one of cases) {
      for (const { tool, arguments: args, may } of one.expect) {
        const input = byName.get(tool)?.input
        for (const [key, values] of [...Object.entries(args), ...Object.entries(may ?? {})]) {
          for (const value of values) {
            // With what the call must have: some functions take no argument alone.
            const asked = Object.fromEntries(Object.entries(args).map(([k, [first]]) => [k, first]))
            const parsed = input?.safeParse({ ...asked, [key]: value })
            expect(parsed?.success, `${one.id} ${key}=${value}`).toBe(true)
            expect(parsed?.data, `${one.id} ${key}`).toHaveProperty(key)
          }
        }
      }
    }
  })
})

describe('the score', () => {
  it('a model that always chooses well is good, and was answered from the made-up home', async () => {
    const model = scripted(right)
    const report = await runEval(model, cases)
    expect(report).toMatchObject({ rightFunction: 1, rightArguments: 1, invented: 0, good: true })
    expect(report.answered).toBe(1)
    expect(report).toMatchObject({ unread: 0, ofTheHome: 34 })
    expect(model.readBack).toHaveLength(40)
    expect(model.readBack.join('\n')).toContain('Luce tavolo')
    // Every right call found something: a question the home cannot answer would measure nothing.
    expect(model.readBack.filter((text) => text.includes('"block":null'))).toEqual([])
    const refused = model.readBack.filter((text) => text.includes('not_proposed'))
    expect(refused.map((text) => /"reason":"(\w+)"/.exec(text)?.[1]).toSorted()).toEqual([
      'by_hand',
      'by_hand',
      'by_hand',
      'which_one',
    ])
    expect(renderMarkdown(report)).toContain('| 42 | 100% | 100% | 0 of 34 | 0 | 100% |')
  })

  it('a model that never asks is right only where nothing was to be asked', async () => {
    const report = await runEval(
      scripted(() => []),
      cases,
    )
    // Two ask for nothing of the home, six are right to ask back.
    expect(report).toMatchObject({ rightFunction: 8 / 42, rightArguments: 8 / 42, answered: 1 })
    expect(report).toMatchObject({ unread: 34, ofTheHome: 34 })
    expect(report.good).toBe(false)
  })

  it('a model that asks for something every time is wrong where nothing was to be asked', async () => {
    const report = await runEval(
      scripted((one) =>
        one.expect.length === 0 ? [{ tool: 'home_weather', input: {} }] : right(one),
      ),
      cases,
    )
    expect(report.rightFunction).toBe(40 / 42)
  })

  it('the right function with another room, or an argument too many, costs the arguments only', async () => {
    const wrong = [
      { tool: 'home_active', input: { room: 'garage', kind: 'light' } },
      { tool: 'home_active', input: { room: 'cucina' } },
      { tool: 'home_active', input: { room: 'cucina', kind: 'light', floor: 1 } },
    ]
    const kitchen = cases.filter((one) => one.id === 'it-lights-kitchen')
    for (const call of wrong) {
      const report = await runEval(
        scripted(() => [call]),
        kitchen,
      )
      expect(report, JSON.stringify(call.input)).toMatchObject({
        rightFunction: 1,
        rightArguments: 0,
      })
    }
    const spelled = await runEval(
      scripted(() => [{ tool: 'home_active', input: { room: ' Cucina', kind: 'light' } }]),
      kitchen,
    )
    expect(spelled.rightArguments).toBe(1)
  })

  it('an argument left empty is one not given, as at the hub', async () => {
    const report = await runEval(
      scripted((one) =>
        right(one).map(({ tool, input }) => ({
          tool,
          input: { floor: null, note: '', ...Object(input) },
        })),
      ),
      cases,
    )
    expect(report).toMatchObject({ rightArguments: 1, good: true })
  })

  it('the names people say find the thing', async () => {
    for (const [id, name] of [
      ['it-garage-door', 'portone del garage'],
      ['it-front-door', "porta d'ingresso"],
    ] as const) {
      const report = await runEval(
        scripted(() => [{ tool: 'home_devices', input: { name } }]),
        cases.filter((one) => one.id === id),
      )
      expect(report.rightArguments, name).toBe(1)
    }
  })

  it('arguments that read well and do not bring the thing back are wrong', async () => {
    const [door] = cases.filter((one) => one.id === 'it-garage-door')
    if (door === undefined) throw new Error('no such question')
    // The names offered instead are in the answer, and are not a find.
    const elsewhere = {
      ...door,
      expect: [
        { tool: 'home_devices', arguments: { name: ['portoncino'] }, finds: ['Portone garage'] },
      ],
    }
    const model = scripted(() => [{ tool: 'home_devices', input: { name: 'portoncino' } }])
    const report = await runEval(model, [elsewhere])
    expect(model.readBack.join()).toContain('Portone garage')
    expect(report).toMatchObject({ rightFunction: 1, rightArguments: 0 })
  })

  it('each question is asked as often as said, and what was answered without a look is counted', async () => {
    let round = 0
    const cameras = cases.filter((one) => one.id === 'it-cameras')
    const report = await runEval(
      scripted((one) => {
        round += 1
        return round === 2 ? [] : right(one)
      }),
      cameras,
      () => undefined,
      3,
    )
    expect(report).toMatchObject({ cases: 3, ofTheHome: 3, unread: 1 })
    expect(report.rightFunction).toBeCloseTo(2 / 3)
  })

  it('a function that does not exist is counted, and one alone is enough to say no', async () => {
    const report = await runEval(
      scripted((one) =>
        one.id === 'it-weather' ? [{ tool: 'home_forecast', input: {} }] : right(one),
      ),
      cases,
    )
    expect(report.rightArguments).toBeGreaterThan(GOOD_FROM)
    expect(report).toMatchObject({ invented: 1, good: false })
    expect(report.results.find((r) => r.id === 'it-weather')?.invented).toEqual(['home_forecast'])
  })

  it('the first choice counts: a second call that is right does not repair it', async () => {
    const report = await runEval(
      scripted((one) => [{ tool: 'home_energy', input: {} }, ...right(one)]),
      cases.filter((one) => one.id === 'it-weather'),
    )
    expect(report.rightFunction).toBe(0)
  })

  it('a model that cannot be reached answered nothing and is not good', async () => {
    const report = await runEval(
      {
        profile,
        people: { stream: async () => ({ kind: 'network', message: 'refused' }) },
      },
      cases.slice(0, 2),
    )
    expect(report).toMatchObject({ answered: 0, good: false })
  })
})
