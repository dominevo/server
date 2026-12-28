/**
 * The function benchmark of the Chat app, as a library (planning#1665): can this model use the light
 * functions of a home? `run.mts` is the command line over it; the spec drives it with a scripted
 * model. Nothing here calls a model on its own.
 *
 * What is measured is the real thing around a made-up home: the hub's own loop (`runChat`), its
 * prompt, its bounds, the functions as the capabilities declare them, and the real reads and proposals
 * behind them. A change is only ever proposed: nobody here says yes to one.
 * Only the home is invented, so nobody's data reaches the model.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
// Deep imports, not the barrel: the types sources are CommonJS under tsx, and an
// ES module cannot see the names a CommonJS `export *` re-exports.
import { runChat } from '../../../packages/addon-ai/src/assist/chat-loop.ts'
import type { ChatRequest } from '../../../packages/addon-ai/src/assist/chat-contract.ts'
import {
  HomeFunctions,
  type HomeFunctionsPort,
} from '../../../packages/addon-ai/src/assist/home-functions.ts'
import type { PeopleOps } from '../../../packages/addon-ai/src/provider.ts'
import { homeChangeCapability } from '../../../packages/types/src/capabilities/home-change.cap.ts'
import { homeReadCapability } from '../../../packages/types/src/capabilities/home-read.cap.ts'
import type { CapabilityDefinition } from '../../../packages/types/src/capabilities/capability-definition.ts'
import type { LlmProfile } from '../../../packages/types/src/capabilities/llm.cap.ts'
import { METHOD_DESCRIPTIONS } from '../../../packages/types/src/generated/method-descriptions.ts'
import type { IScopedLogger } from '../../../packages/types/src/interfaces/logging.ts'
import type { McpToolEntry } from '../../../packages/types/src/schemas/api-catalog.ts'
import { withoutBlanks } from '../../../server/backend/src/api/core/blank-arguments.ts'
import { madeUpChanges } from '../../../server/backend/src/core/home-change/__tests__/made-up-changes.ts'
import { createHomeChangeProvider } from '../../../server/backend/src/core/home-change/home-change.provider.ts'
import { createPendingChanges } from '../../../server/backend/src/core/home-change/pending-changes.ts'
import { NOW } from '../../../server/backend/src/core/home-read/__tests__/made-up-home.ts'
import { createHomeReadProvider } from '../../../server/backend/src/core/home-read/home-read.provider.ts'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_OUT_DIR = path.resolve(HERE, '..', '..', '..', 'test-output/assistant-tools')
/**
 * The bar of the report: right function AND arguments. It is only written in the file; the hub does
 * not read it and offers the functions to every model that takes them.
 */
export const GOOD_FROM = 0.85
const MAX_ANSWER_CHARS = 1_000

const ValueSchema = z.union([z.string(), z.number(), z.boolean()])
const ArgumentsSchema = z.record(z.string(), z.array(ValueSchema).min(1))
const ExpectedCallSchema = z.strictObject({
  tool: z.string(),
  /** Each must be there, with one of these values. */
  arguments: ArgumentsSchema,
  /** Each may be there, with one of these values. Any other argument is a wrong one. */
  may: ArgumentsSchema.optional(),
  /** Names the call must bring back: arguments that read well and find nothing are wrong. */
  finds: z.array(z.string()).min(1).optional(),
})
export type ExpectedCall = z.infer<typeof ExpectedCallSchema>
const CaseSchema = z.strictObject({
  id: z.string(),
  lang: z.enum(['it', 'en']),
  question: z.string(),
  /** Any of these calls is right; empty = the model must answer without a function. */
  expect: z.array(ExpectedCallSchema),
  /** Asking the person back, or telling them to do it by hand, is right too. */
  mayAsk: z.boolean().default(false),
})
export type ToolCase = z.infer<typeof CaseSchema>

export function loadCases(): readonly ToolCase[] {
  const raw: unknown = JSON.parse(readFileSync(path.join(HERE, 'cases.json'), 'utf8'))
  return z.array(CaseSchema).parse(raw)
}

interface LightTool {
  readonly entry: McpToolEntry
  readonly cap: 'homeRead' | 'homeChange'
  readonly method: string
  readonly input: z.ZodType
}

/** The functions as the capability declares them: a change there is measured here, with no copy. */
export function lightTools(): readonly LightTool[] {
  return [
    ...toolsOf('homeRead', homeReadCapability),
    ...toolsOf('homeChange', homeChangeCapability),
  ]
}

function toolsOf(cap: LightTool['cap'], { methods }: CapabilityDefinition): readonly LightTool[] {
  return Object.entries(methods).flatMap(([method, { input, mcp }]) =>
    mcp === undefined
      ? []
      : [
          {
            cap,
            method,
            input,
            entry: {
              tool: mcp.tool,
              path: `${cap}.${method}`,
              description: METHOD_DESCRIPTIONS[`${cap}.${method}`] ?? null,
              effect: mcp.effect,
              toolset: mcp.toolset,
              data: mcp.data,
              inputSchema: z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' }),
              preview: null,
              omit: [],
            },
          },
        ],
  )
}

export interface AskedCall {
  readonly tool: string
  readonly input: unknown
}

/** The hub's two doors, over the made-up home. */
function homeDoors(
  tools: readonly LightTool[],
  readBack: (result: unknown) => void,
): HomeFunctionsPort {
  const ports = madeUpChanges()
  const providers = {
    homeRead: createHomeReadProvider(ports.reads, () => NOW),
    homeChange: createHomeChangeProvider({
      ports,
      pending: createPendingChanges(() => NOW),
      person: { userId: 'benchmark', inPerson: false },
      logger: QUIET,
      now: () => NOW,
    }),
  }
  return {
    functionsFor: async () => ({ status: 'ok', tools: tools.map(({ entry }) => entry) }),
    callFor: async ({ tool, input }) => {
      const found = tools.find(({ entry }) => entry.tool === tool)
      if (found === undefined) return { status: 'unknown-tool' }
      const parsed = found.input.safeParse(withoutBlanks(input, found.entry.inputSchema))
      if (!parsed.success) {
        const fields = parsed.error.issues.map((issue) => String(issue.path[0] ?? 'arguments'))
        return { status: 'bad-arguments', fields: [...new Set(fields)] }
      }
      const provider = providers[found.cap]
      const run: unknown = Reflect.get(provider, found.method)
      if (typeof run !== 'function') return { status: 'failed' }
      const result: unknown = await Reflect.apply(run, provider, [parsed.data])
      readBack(result)
      return { status: 'ok', result }
    },
  }
}

export interface CaseResult {
  readonly id: string
  readonly lang: ToolCase['lang']
  readonly rightFunction: boolean
  readonly rightArguments: boolean
  /** Something of the home was asked, and it answered without looking or proposing. */
  readonly unread: boolean
  /** Names it asked for that do not exist. */
  readonly invented: readonly string[]
  readonly calls: readonly AskedCall[]
  /** How the run ended: `done`, or the refusal. */
  readonly status: string
  readonly answered: boolean
  readonly latencyMs: number
  readonly tokens: number | null
}

const plain = (value: unknown): string => String(value).trim().toLocaleLowerCase('it')
const oneOf = (value: unknown, accepted: readonly unknown[] | undefined): boolean =>
  accepted?.some((one) => plain(one) === plain(value)) ?? false

/** Whether a call is one of the right ones: every argument asked for, and none that changes the question. */
export function argumentsFit(input: unknown, expected: ExpectedCall): boolean {
  // As the hub reads them: an argument left empty was not given.
  const filled = withoutBlanks(input, null)
  const given = Object.entries(typeof filled === 'object' && filled !== null ? filled : {})
  const named = new Set(given.map(([key]) => key))
  return (
    Object.keys(expected.arguments).every((key) => named.has(key)) &&
    given.every(
      ([key, value]) => oneOf(value, expected.arguments[key]) || oneOf(value, expected.may?.[key]),
    )
  )
}

/** Whether the rows of a result, or the things of a proposed change, hold every name. Its hint does not count: that lists what was NOT found. */
export function holds(result: unknown, names: readonly string[]): boolean {
  const at = (key: string): unknown =>
    typeof result === 'object' && result !== null ? Reflect.get(result, key) : null
  const rows = plain(JSON.stringify(at('block') ?? at('change') ?? null))
  return names.every((name) => rows.includes(plain(name)))
}

/**
 * The FIRST call is judged: a model that needs a second try has cost the person a wait. A question
 * without a function is right when nothing was asked, or when the person has to be asked back.
 */
export function judge(
  { expect: expected, mayAsk }: Pick<ToolCase, 'expect' | 'mayAsk'>,
  calls: readonly AskedCall[],
  firstResult: unknown,
): Pick<CaseResult, 'rightFunction' | 'rightArguments'> {
  const [first] = calls
  if (expected.length === 0 || first === undefined) {
    const right = first === undefined && (expected.length === 0 || mayAsk)
    return { rightFunction: right, rightArguments: right }
  }
  const same = expected.filter(({ tool }) => tool === first.tool)
  return {
    rightFunction: same.length > 0,
    rightArguments: same.some(
      (one) => argumentsFit(first.input, one) && holds(firstResult, one.finds ?? []),
    ),
  }
}

const silent = (): void => undefined
const QUIET: IScopedLogger = {
  debug: silent,
  info: silent,
  warn: silent,
  error: silent,
  child: () => QUIET,
  withTags: () => QUIET,
}

const LANGUAGE = { it: ['it', 'en'], en: ['en'] } as const

/** A question no model can answer without looking at the home first. */
const isOfTheHome = ({ expect, mayAsk }: ToolCase): boolean => expect.length > 0 && !mayAsk

export interface BenchedModel {
  readonly profile: LlmProfile
  readonly people: Pick<PeopleOps, 'stream'>
}

/** One question through the hub's own loop. */
export async function askOne(model: BenchedModel, target: ToolCase): Promise<CaseResult> {
  const tools = lightTools()
  const calls: AskedCall[] = []
  const results: unknown[] = []
  const people: PeopleOps = {
    run: () => Promise.reject(new Error('the benchmark only streams')),
    cancel: async () => undefined,
    stream: async (request, opts) => {
      const opened = await model.people.stream(request, opts)
      if (opened.kind !== 'open') return opened
      return {
        ...opened,
        chunks: (async function* () {
          for await (const chunk of opened.chunks) {
            // Seen here, before the loop drops a name it does not know.
            if (chunk.kind === 'calls') {
              calls.push(...chunk.calls.map(({ name, input }) => ({ tool: name, input })))
            }
            yield chunk
          }
        })(),
      }
    },
  }
  let text = ''
  let tokens: number | null = null
  const startedAt = Date.now()
  const request: ChatRequest = {
    requestId: randomUUID(),
    turns: [{ role: 'person', text: target.question }],
    languages: [...LANGUAGE[target.lang]],
    acceptedReach: 'hub-local',
  }
  const outcome = await runChat({
    people,
    profile: model.profile,
    request,
    // One question and no earlier answer: nothing to leave out.
    requestWithoutHome: request,
    pictures: new Map(),
    maxOutputChars: MAX_ANSWER_CHARS,
    nonce: randomUUID(),
    sink: {
      started: silent,
      writing: silent,
      text: async (delta) => {
        text += delta
      },
    },
    signal: new AbortController().signal,
    // The home stands still at one moment, so the questions about today have one answer.
    now: () => NOW,
    spent: silent,
    calling: silent,
    functions: new HomeFunctions({
      port: homeDoors(tools, (result) => results.push(result)),
      logger: QUIET,
      now: () => NOW,
    }),
    access: { questions: true, changes: true },
    ticket: 'made-up',
    userId: 'benchmark',
    // Nothing of anybody's is read, so there is nothing to agree to.
    home: { kind: 'allowed' },
    look: silent,
    ran: silent,
    readsHome: silent,
    resend: async () => ({ profile: model.profile, withoutHome: false }),
    mintId: () => randomUUID(),
  })
  if (outcome.status === 'done' && outcome.usage !== undefined) {
    tokens = outcome.usage.inputTokens + outcome.usage.outputTokens
  }
  const known = new Set(tools.map(({ entry }) => entry.tool))
  const answered = outcome.status === 'done' && text.trim() !== ''
  return {
    id: target.id,
    lang: target.lang,
    ...judge(target, calls, results[0]),
    unread: isOfTheHome(target) && answered && calls.length === 0,
    invented: [...new Set(calls.map(({ tool }) => tool).filter((name) => !known.has(name)))],
    calls,
    status: outcome.status,
    answered,
    latencyMs: Date.now() - startedAt,
    tokens,
  }
}

export interface ToolReport {
  readonly model: string
  readonly cases: number
  readonly rightFunction: number
  readonly rightArguments: number
  /** Answers to questions of the home, and how many of them came without any function. */
  readonly ofTheHome: number
  readonly unread: number
  /** Questions in which it asked for a function that does not exist. */
  readonly invented: number
  readonly answered: number
  readonly seconds: number
  /** Enough right calls, nothing invented, enough answers. A line of the report, not a switch. */
  readonly good: boolean
  readonly results: readonly CaseResult[]
}

const share = (count: number, of: number): number => (of === 0 ? 0 : count / of)

export function reportOf(
  model: string,
  results: readonly CaseResult[],
  cases: readonly ToolCase[],
): ToolReport {
  const ofTheHome = new Set(cases.filter(isOfTheHome).map(({ id }) => id))
  const rate = (of: (result: CaseResult) => boolean): number =>
    share(results.filter(of).length, results.length)
  const rightArguments = rate((r) => r.rightArguments)
  const invented = results.filter((r) => r.invented.length > 0).length
  const answered = rate((r) => r.answered)
  return {
    model,
    cases: results.length,
    rightFunction: rate((r) => r.rightFunction),
    rightArguments,
    ofTheHome: results.filter(({ id, answered: said }) => said && ofTheHome.has(id)).length,
    unread: results.filter((r) => r.unread).length,
    invented,
    answered,
    seconds: Math.round(results.reduce((sum, r) => sum + r.latencyMs, 0) / 1000),
    good: rightArguments >= GOOD_FROM && invented === 0 && answered >= GOOD_FROM,
    results,
  }
}

export async function runEval(
  model: BenchedModel,
  cases: readonly ToolCase[],
  onCase: (result: CaseResult) => void = silent,
  /** How often each question is asked: what a model does once it may not do again. */
  repeat = 1,
): Promise<ToolReport> {
  const results: CaseResult[] = []
  // One after the other: a small model on a small machine answers one person at a time.
  for (const target of Array.from({ length: repeat }, () => cases).flat()) {
    const result = await askOne(model, target)
    results.push(result)
    onCase(result)
  }
  return reportOf(model.profile.model, results, cases)
}

const percent = (value: number): string => `${Math.round(value * 100)}%`

export function renderMarkdown(report: ToolReport): string {
  return [
    `# Functions of a home: ${report.model}`,
    '',
    '| Questions | Right function | Right arguments | Home answered without a function | Invented a function | Answered | Seconds | Over the bar |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    `| ${report.cases} | ${percent(report.rightFunction)} | ${percent(report.rightArguments)} | ${report.unread} of ${report.ofTheHome} | ${report.invented} | ${percent(report.answered)} | ${report.seconds} | ${report.good ? 'yes' : 'no'} |`,
    '',
    '| Question | Function | Arguments | Asked | End | ms |',
    '| --- | --- | --- | --- | --- | --- |',
    ...report.results.map(
      (r) =>
        `| ${r.id} | ${r.rightFunction ? 'ok' : 'WRONG'} | ${r.rightArguments ? 'ok' : 'WRONG'} | ${r.calls.map((c) => `\`${c.tool} ${JSON.stringify(c.input)}\``).join(' ') || 'nothing'} | ${r.status} | ${r.latencyMs} |`,
    ),
    '',
  ].join('\n')
}

export async function writeReport(report: ToolReport, dir: string): Promise<readonly string[]> {
  await mkdir(dir, { recursive: true })
  const name = report.model.replaceAll(/[^\w.-]+/g, '_')
  const files = [path.join(dir, `${name}.json`), path.join(dir, `${name}.md`)] as const
  await writeFile(files[0], `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(files[1], renderMarkdown(report))
  return files
}
