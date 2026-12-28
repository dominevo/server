/**
 * The functions a conversation may use to read the home (planning#1665, D1290), and what bounds
 * them. The hub runs them: which exist is its MCP catalog (the light read tools), who
 * asks is the PERSON, through the ticket of their own request.
 *
 * What a function answers is DATA. It goes to the model quoted under the call's marker, cut to a
 * length and without ids; the part an app draws goes to the app from here, never through the model.
 * A name in the home is text for the model, never an instruction to the hub: a function reads only
 * what the same person may read, or puts a card on their screen, and none changes the home. A change is made by the person's own answer to the card, whose token goes to their app and
 * never to the model; the hub wrote the card, and says on it when it cannot see what a script changes
 * (D1294).
 *
 * Every call is logged with the function, how it ended, the time and the size: never an argument,
 * never an answer.
 */
import {
  type AiAssistChatLook,
  HomeAnswerSchema,
  type HomeChangeSaid,
  type HomeProposal,
  HomeProposalSchema,
  type IScopedLogger,
  type McpCallForInput,
  type McpCallForOutput,
  type McpFunctionsForOutput,
  type McpToolEntry,
} from '@dominevo/types'
import type { LlmFunction } from '../client/llm-client.js'
import type { LlmFunctionCall } from '../stream/model-stream.js'
import type { FunctionsRefused } from './chat-run.js'
import { NOT_COVERED_FUNCTION, notCoveredKind, notCoveredText } from './not-covered.js'

/** Functions run for one answer. */
export const HOME_MAX_CALLS = 5
/** Changes proposed in one answer, each with its card. */
export const HOME_MAX_CHANGES = 3
/** Times the model is asked for one answer: the last one has no functions left. */
export const HOME_MAX_ROUNDS = 6
export const HOME_CALL_TIMEOUT_MS = 10_000
/** For the list of functions: every answer waits for it, also one that needs none. */
export const HOME_LIST_TIMEOUT_MS = 2_000
/** What the model is told of one answer. */
export const HOME_MAX_RESULT_CHARS = 4_000
const MODEL_WITHOUT_FUNCTIONS_MS = 60 * 60_000

/** The hub's own doors (`mcp.functionsFor`, `mcp.callFor`). */
export interface HomeFunctionsPort {
  functionsFor(input: { readonly ticket: string }): Promise<McpFunctionsForOutput>
  callFor(input: McpCallForInput): Promise<McpCallForOutput>
}

export interface HomeSession {
  readonly functions: readonly LlmFunction[]
  /** What became of the changes this person was asked about a moment ago. */
  readonly changes: readonly HomeChangeSaid[]
  /** Whether the answer of a function belongs to the home or to a person. */
  readsHome(name: string): boolean
  /** Runs one call and answers in words for the model. Never throws. */
  run(
    call: LlmFunctionCall,
    signal: AbortSignal,
    look: (look: AiAssistChatLook) => void,
  ): Promise<HomeCallEnd>
}

export type HomeCallEnd =
  | { readonly kind: 'answered'; readonly text: string }
  /** The person left or stopped it. */
  | { readonly kind: 'stopped' }
  /** Their credential no longer stands: nothing more is read. */
  | { readonly kind: 'gone' }

export type OpenedHome =
  | { readonly kind: 'open'; readonly session: HomeSession }
  /** The answer goes on without the home. */
  | { readonly kind: 'none' }
  | { readonly kind: 'gone' }

const TIMED_OUT = Symbol('timed out')
const STOPPED = Symbol('stopped')

/** The wait ends with the call, the bound or the person, whichever comes first. */
async function within<T>(
  promise: Promise<T>,
  ms: number,
  signal: AbortSignal,
): Promise<T | typeof TIMED_OUT | typeof STOPPED> {
  promise.catch(() => undefined)
  if (signal.aborted) return STOPPED
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop: (() => void) | undefined
  const bound = new Promise<typeof TIMED_OUT | typeof STOPPED>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms)
    stop = () => resolve(STOPPED)
    signal.addEventListener('abort', stop, { once: true })
  })
  try {
    return await Promise.race([promise, bound])
  } finally {
    clearTimeout(timer)
    if (stop !== undefined) signal.removeEventListener('abort', stop)
  }
}

/** A count that stopped at a limit reads as one: a figure alone would be told as the whole. */
function countInWords(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !('atLeast' in value)) return value
  const { atLeast, ...rest } = value
  return atLeast === true && 'count' in rest ? { ...rest, count: `${rest.count} or more` } : rest
}

/** An answer as the model reads it: names and figures, no ids, no more than fits. */
function forModel(result: unknown): string {
  const text = JSON.stringify(result, (key, value: unknown) =>
    key === 'deviceId' ? undefined : countInWords(value),
  )
  if (text === undefined) return 'null'
  return text.length <= HOME_MAX_RESULT_CHARS
    ? text
    : `${text.slice(0, HOME_MAX_RESULT_CHARS)} (cut here: there is more)`
}

/** The card's token and its bound are the app's: the model reads that a card waits, no more. */
function proposalForModel(proposal: HomeProposal): string {
  if (proposal.status === 'not_proposed') return forModel(proposal)
  const { change, hint } = proposal
  return forModel({
    status: 'waiting for the person to confirm on their screen; nothing has changed yet',
    change,
    hint,
  })
}

const TOO_MANY_CHANGES = `No more than ${HOME_MAX_CHANGES} changes are proposed in one answer. Tell the person to answer those first.`

const SAID: Readonly<Record<'refused' | 'unknown-tool' | 'failed' | 'timeout', string>> = {
  refused: 'This person may not ask for this.',
  'unknown-tool': 'There is no such function. Use only the functions you were given.',
  failed: 'It could not be read right now.',
  timeout: 'It could not be read in time.',
}

/** How one call ended, for the usage of the run: a name and a word, never what was asked. */
export interface HomeCallRan {
  readonly function: string
  readonly outcome: string
}

/** What the administrator lets the model of this run do in the home. */
export interface HomeAccess {
  readonly questions: boolean
  readonly changes: boolean
}

export interface HomeFunctionsDeps {
  readonly port: HomeFunctionsPort
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly timeoutMs?: number
}

interface OfferedHome {
  readonly ticket: string
  readonly userId: string
  readonly tools: readonly McpToolEntry[]
  readonly changes: readonly HomeChangeSaid[]
  readonly timeoutMs: number
  readonly ran: (call: HomeCallRan) => void
}

export class HomeFunctions {
  /** Models whose service refused a request with functions, until when. */
  private readonly without = new Map<string, number>()

  constructor(private readonly deps: HomeFunctionsDeps) {}

  /**
   * A service turned a request with functions away and answered the same one without. Only when it
   * named functions as the reason is it not asked with them for a while: a request that was too long,
   * or a bad moment, says nothing about the next question or the next person.
   */
  noteRefused(key: string, model: string, why: FunctionsRefused): void {
    if (why.named) this.without.set(key, this.deps.now() + MODEL_WITHOUT_FUNCTIONS_MS)
    this.deps.logger.warn('ai chat: a request with functions was refused and answered without', {
      meta: { model, code: why.code, reason: why.named ? 'takes-no-functions' : 'not-said' },
    })
  }

  isWithout(model: string): boolean {
    return (this.without.get(model) ?? 0) > this.deps.now()
  }

  /** What this person may ask, for the length of their request. */
  async open(
    ticket: string,
    userId: string,
    signal: AbortSignal,
    ran: (call: HomeCallRan) => void,
    may: HomeAccess,
  ): Promise<OpenedHome> {
    const timeoutMs = this.deps.timeoutMs ?? HOME_CALL_TIMEOUT_MS
    const listMs = Math.min(timeoutMs, HOME_LIST_TIMEOUT_MS)
    let answered: Awaited<ReturnType<typeof within<McpFunctionsForOutput>>>
    try {
      answered = await within(this.deps.port.functionsFor({ ticket }), listMs, signal)
    } catch (err) {
      // An older hub, or one that is starting. The conversation does not depend on it.
      this.deps.logger.warn('ai chat: the functions of the home could not be read', {
        meta: { userId, error: err instanceof Error ? err.name : 'unknown' },
      })
      return { kind: 'none' }
    }
    if (answered === STOPPED) return { kind: 'none' }
    if (answered === TIMED_OUT) {
      this.deps.logger.warn('ai chat: the functions of the home did not come in time', {
        meta: { userId },
      })
      return { kind: 'none' }
    }
    if (answered.status === 'gone') return { kind: 'gone' }
    const { changes = [] } = answered
    const tools = answered.tools.filter(({ effect }) =>
      effect === 'propose' ? may.changes : may.questions,
    )
    if (tools.length === 0) return { kind: 'none' }
    const session = this.sessionOf({ ticket, userId, tools, changes, timeoutMs, ran })
    return { kind: 'open', session }
  }

  private sessionOf(offered: OfferedHome): HomeSession {
    const { ticket, userId, tools, changes, timeoutMs, ran } = offered
    const { port, logger, now } = this.deps
    const byName = new Map(tools.map((tool) => [tool.tool, tool]))
    let proposed = 0
    return {
      changes,
      functions: [
        ...tools.map((tool) => ({
          name: tool.tool,
          description: tool.description ?? tool.tool,
          inputSchema: tool.inputSchema ?? { type: 'object', properties: {} },
        })),
        NOT_COVERED_FUNCTION,
      ],
      readsHome: (name) => byName.has(name) && byName.get(name)?.data !== 'public',
      run: async (call, signal, look) => {
        if (call.name === NOT_COVERED_FUNCTION.name) {
          const kind = notCoveredKind(call.input)
          // The usage row names the person: the kind stays out of it.
          ran({ function: NOT_COVERED_FUNCTION.name, outcome: 'ok' })
          logger.info('ai chat: not covered', { meta: { kind } })
          return { kind: 'answered', text: notCoveredText(kind) }
        }
        // A name the model made up is its words: it is neither shown nor logged.
        const known = byName.has(call.name)
        const startedAt = now()
        const log = (outcome: string, chars: number): void => {
          const named = known ? call.name : 'unknown'
          ran({ function: named, outcome })
          logger.info('ai chat function', {
            meta: { userId, function: named, outcome, ms: now() - startedAt, chars },
          })
        }
        if (!known) {
          log('unknown-tool', 0)
          return { kind: 'answered', text: SAID['unknown-tool'] }
        }
        const proposes = byName.get(call.name)?.effect === 'propose'
        if (proposes && proposed >= HOME_MAX_CHANGES) {
          log('too-many-changes', 0)
          return { kind: 'answered', text: TOO_MANY_CHANGES }
        }
        const shown = { id: call.id, function: call.name }
        look({ ...shown, state: 'looking' })
        let answer: McpCallForOutput | typeof TIMED_OUT | typeof STOPPED
        try {
          answer = await within(
            port.callFor({ ticket, tool: call.name, input: call.input }),
            timeoutMs,
            signal,
          )
        } catch {
          answer = { status: 'failed' }
        }
        if (answer === STOPPED || signal.aborted) {
          log('stopped', 0)
          return { kind: 'stopped' }
        }
        if (answer === TIMED_OUT) {
          log('timeout', 0)
          look({ ...shown, state: 'failed' })
          return { kind: 'answered', text: SAID.timeout }
        }
        if (answer.status === 'gone') {
          log('gone', 0)
          return { kind: 'gone' }
        }
        if (answer.status === 'bad-arguments') {
          log('bad-arguments', 0)
          look({ ...shown, state: 'failed' })
          return {
            kind: 'answered',
            text: `These arguments do not fit: ${answer.fields.join(', ')}. Correct them or leave them out.`,
          }
        }
        if (answer.status !== 'ok') {
          log(answer.status, 0)
          look({ ...shown, state: answer.status === 'failed' ? 'failed' : 'refused' })
          return { kind: 'answered', text: SAID[answer.status] }
        }
        if (proposes) {
          const read = HomeProposalSchema.safeParse(answer.result)
          if (!read.success) {
            log('failed', 0)
            look({ ...shown, state: 'failed' })
            return { kind: 'answered', text: SAID.failed }
          }
          const proposal = read.data
          if (proposal.status === 'proposed') proposed += 1
          const told = proposalForModel(proposal)
          log(proposal.status === 'proposed' ? 'proposed' : proposal.reason, told.length)
          look({ ...shown, state: 'done', proposal })
          return { kind: 'answered', text: told }
        }
        const text = forModel(answer.result)
        log('ok', text.length)
        const home = HomeAnswerSchema.safeParse(answer.result)
        look({
          ...shown,
          state: 'done',
          ...(home.success
            ? {
                about: home.data.about,
                block: home.data.block,
                more: home.data.more,
                credit: home.data.credit,
                unread: home.data.unread,
              }
            : {}),
        })
        return { kind: 'answered', text }
      },
    }
  }
}
