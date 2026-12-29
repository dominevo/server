/**
 * One answer of a chat, from the person's question to the last word (planning#1665): the model is
 * asked, the functions it wants are run, and it is asked again with what they answered, until it
 * answers or a bound is reached. Without functions this is one call, as it always was.
 *
 * Before the model is asked again the hub looks once more at where the answer goes (`resend`): what
 * was read in the home must not reach a destination that changed, or was withdrawn, meanwhile. It
 * also counts what the answer has used of the person's day. One bound of time holds all of it.
 */
import type { AiAssistChatLook, AiAssistConsentNeeded, LlmProfile } from '@dominevo/types'
import type { LlmFunctionStep } from '../client/llm-client.js'
import { isOwnProfileId } from '../own/own-ids.js'
import {
  CHAT_TOTAL_MS,
  type ChatFailure,
  type ChatRequest,
  type ChatUsage,
} from './chat-contract.js'
import { AnswerText, type ChatCall, type ChatCallOutcome, runChatCall } from './chat-run.js'
import {
  HOME_MAX_CALLS,
  HOME_MAX_ROUNDS,
  type HomeAccess,
  type HomeCallRan,
  type HomeFunctions,
  type HomeSession,
} from './home-functions.js'
import { homeDataBlock } from './prompts.js'

/** `allowed` also for a model of the house: nothing leaves then. */
export type HomeAnswerFor =
  | { readonly kind: 'allowed' }
  /** They said no for this question: the model is offered nothing. */
  | { readonly kind: 'declined' }
  | { readonly kind: 'ask'; readonly failure: AiAssistConsentNeeded }

export interface StillSent {
  readonly profile: LlmProfile
  /** Not any more, and the app cannot ask the person: the answer goes on without the home. */
  readonly withoutHome: boolean
}

export interface ChatLoop extends Omit<ChatCall, 'home' | 'answer' | 'spent' | 'overdue'> {
  readonly spent: ChatCall['spent']
  /** One model call begins: the runner counts them. */
  readonly calling: () => void
  /** `null` = there are none, or this model may do nothing in the home. */
  readonly functions: HomeFunctions | null
  readonly access: HomeAccess
  /** Who asks, for the hub; `null` = it made no ticket. */
  readonly ticket: string | null
  readonly userId: string
  /** What the person said about sending what is read in the home to a model online. */
  readonly home: HomeAnswerFor
  /** What was looked at, for the app. */
  readonly look: (look: AiAssistChatLook) => void
  /** One function ended, for the usage of the run. */
  readonly ran: (call: HomeCallRan) => void
  /** Something of the home is about to be read for this answer. */
  readonly readsHome: () => void
  /** The profile as it reads now and whether the home still goes there, or why nothing more is sent. */
  readonly resend: () => Promise<StillSent | ChatFailure>
  /** The same question without an earlier answer that may hold something of the home. */
  readonly requestWithoutHome: ChatRequest
  readonly mintId: () => string
}

export type ChatLoopOutcome = Exclude<ChatCallOutcome, { status: 'asked' | 'no-functions' }>

const SESSION_OVER: ChatFailure = { status: 'unavailable', reason: 'hub-not-permitted' }
const TOO_MANY = 'You have used all your functions for this answer. Answer with what you know.'

/** Monday 28 December 2026, 14:30, where the hub is. */
function nowInWords(ms: number): string {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short' }).format(ms)
}

export function runChat(loop: ChatLoop): Promise<ChatLoopOutcome> {
  return runWithin({ ...loop, overdue: AbortSignal.timeout(CHAT_TOTAL_MS) })
}

type BoundLoop = ChatLoop & Pick<ChatCall, 'overdue'>

/** Why an answer that was cut short ended; `null` = it was not. */
function cutShort({ signal, overdue }: BoundLoop): ChatLoopOutcome | null {
  if (signal.aborted) return { status: 'cancelled' }
  return overdue.aborted ? { status: 'error' } : null
}

async function runWithin(loop: BoundLoop): Promise<ChatLoopOutcome> {
  const ending = AbortSignal.any([loop.signal, loop.overdue])
  const opened = await openHome(loop, ending)
  if (opened === 'gone') return SESSION_OVER
  const cut = cutShort(loop)
  if (cut !== null) return cut
  const answer = new AnswerText(loop.maxOutputChars)
  if (opened === 'not-asked') return withoutHome(loop, answer)
  // The list took a moment: what was agreed when the answer began may have been taken back.
  const begins = await loop.resend()
  if ('status' in begins) return begins
  if (begins.withoutHome || opened === null) return withoutHome(loop, answer, begins)

  const { functions } = opened
  const now = nowInWords(loop.now())
  // They name things of the home: told where the home may go, and the answer may repeat them.
  const changes = loop.home.kind === 'allowed' ? opened.changes : []
  if (changes.length > 0) loop.readsHome()
  let { profile } = begins
  let steps: readonly LlmFunctionStep[] = []
  let used = 0
  /** What the service reported for the rounds so far; `null` = it did not, for one of them. */
  let usage: ChatUsage | null = { inputTokens: 0, outputTokens: 0 }
  for (let round = 1; ; round += 1) {
    const answerNow = round >= HOME_MAX_ROUNDS || used >= HOME_MAX_CALLS
    loop.calling()
    const outcome = await runChatCall({
      ...loop,
      profile,
      home: { functions, steps, answerNow, now, changes },
      answer,
    })
    if (outcome.status === 'no-functions') {
      const again = await loop.resend()
      if ('status' in again) return again
      const cutBefore = cutShort(loop)
      if (cutBefore !== null) return cutBefore
      const plain = await withoutHome(loop, answer, again)
      if (plain.status === 'done') {
        // Which models a person has on an account of their own is theirs: a line names the account.
        const named = isOwnProfileId(profile.id) ? profile.id : profile.model
        loop.functions?.noteRefused(modelKey(profile), named, outcome.why)
      }
      return plain
    }
    if (outcome.status === 'done') return withUsageOfAll(outcome, usage)
    if (outcome.status !== 'asked') return outcome
    usage = sumOf(usage, outcome.usage)
    if (loop.home.kind === 'ask' && outcome.calls.some((call) => opened.readsHome(call.name))) {
      return loop.home.failure
    }
    const results: { call: (typeof outcome.calls)[number]; text: string }[] = []
    for (const call of outcome.calls) {
      if (used >= HOME_MAX_CALLS) {
        results.push({ call, text: TOO_MANY })
        continue
      }
      used += 1
      if (opened.readsHome(call.name)) loop.readsHome()
      const end = await opened.run(call, ending, loop.look)
      if (end.kind === 'stopped') return cutShort(loop) ?? { status: 'cancelled' }
      if (end.kind === 'gone') return SESSION_OVER
      // A marker of its own: a text that saw an earlier one cannot close this block.
      results.push({ call, text: homeDataBlock(loop.mintId(), end.text) })
    }
    steps = [...steps, { replay: outcome.replay, results }]
    const still = await loop.resend()
    if ('status' in still) return still
    const cutNow = cutShort(loop)
    if (cutNow !== null) return cutNow
    profile = still.profile
    answer.part()
    // What was read stays here: the question is answered with what may still go out.
    if (still.withoutHome) return withoutHome(loop, answer, still)
  }
}

function sumOf(before: ChatUsage | null, now: ChatUsage | undefined): ChatUsage | null {
  if (before === null || now === undefined) return null
  return {
    inputTokens: before.inputTokens + now.inputTokens,
    outputTokens: before.outputTokens + now.outputTokens,
  }
}

/** The figure an app shows is the whole answer's, or none: never that of its last round. */
function withUsageOfAll(
  done: Extract<ChatLoopOutcome, { status: 'done' }>,
  before: ChatUsage | null,
): ChatLoopOutcome {
  const { usage: last, ...rest } = done
  const usage = sumOf(before, last)
  return usage === null ? rest : { ...rest, usage }
}

/** The one call a chat was before functions, and still is for a model that takes none. */
async function withoutHome(
  loop: BoundLoop,
  answer: AnswerText,
  still: StillSent = { profile: loop.profile, withoutHome: false },
): Promise<ChatLoopOutcome> {
  loop.calling()
  const request = still.withoutHome ? loop.requestWithoutHome : loop.request
  const outcome = await runChatCall({
    ...loop,
    profile: still.profile,
    request,
    home: null,
    answer,
  })
  // Asked for nothing, it can ask for nothing: a model that does anyway has not answered.
  return outcome.status === 'asked' || outcome.status === 'no-functions'
    ? { status: 'error' }
    : outcome
}

/** `not-asked`: nothing was waited for. */
/** Whether the model could look at the home at all, whatever the person says. */
export function mayLook({
  functions,
  ticket,
  profile,
}: Pick<ChatLoop, 'functions' | 'ticket' | 'profile'>): boolean {
  return functions !== null && ticket !== null && !functions.isWithout(modelKey(profile))
}

async function openHome(
  loop: ChatLoop,
  ending: AbortSignal,
): Promise<HomeSession | 'gone' | 'not-asked' | null> {
  const { functions, ticket } = loop
  if (functions === null || ticket === null || loop.home.kind === 'declined') return 'not-asked'
  if (!mayLook(loop)) return 'not-asked'
  const opened = await functions.open(ticket, loop.userId, ending, loop.ran, loop.access)
  if (opened.kind === 'gone') return 'gone'
  return opened.kind === 'open' ? opened.session : null
}

/** A profile that is pointed at another model is asked again. */
const modelKey = (profile: LlmProfile): string => `${profile.id}:${profile.model}`
