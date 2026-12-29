/**
 * `POST /addon/ai/chat` — a conversation with the hub's model, one line of the answer at a time
 * (planning#1563).
 *
 * The hub refuses a person without the `ai.assist` feature (the plane declares it), in its own words,
 * and says who is asking and whether a person holds it in headers it alone writes. The handler refuses
 * a token by them. It decides nothing about the model: it reads the request, hands it to the runner
 * every other `ai-assist` run goes through, and writes what comes.
 *
 * A refusal that comes before the answer is one JSON object: on 401, 403, 413 and 429 as the body,
 * otherwise as the one line of a 200. Nothing a person wrote is logged, not even in part.
 *
 * The connection closing IS the stop: the hub's proxy closes ours when the person's closes.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  type AddonDataPlaneServeOptions,
  AI_ASSIST_FEATURE,
  type CapCaller,
  type DataPlaneCaller,
  type DataPlaneHandler,
  dataPlaneCallerOf,
  type IScopedLogger,
} from '@dominevo/types'
import { readChatBody } from './chat-body.js'
import {
  CHAT_MAX_BODY_BYTES,
  CHAT_PING_MS,
  CHAT_PREFIX,
  CHAT_STALL_MS,
  type ChatErrorLine,
  errorLineOf,
  httpStatusOf,
} from './chat-contract.js'
import { LineWriter } from './line-writer.js'
import { mayUse } from './may-use.js'
import type { AssistRunner } from './run.js'

export interface ChatPlaneDeps {
  readonly runner: Pick<AssistRunner, 'chat'>
  readonly logger: IScopedLogger
  readonly pingMs?: number
  readonly stallMs?: number
}

/** Requests of one person read into memory at once; one more is `busy`, unread. */
const MAX_BODIES_PER_PERSON = 2

const NO_STORE = 'no-store, no-transform'
const NOT_PERMITTED: ChatErrorLine = {
  type: 'error',
  failure: 'unavailable',
  reason: 'hub-not-permitted',
}

function refuse(res: ServerResponse, status: number, line: ChatErrorLine): void {
  const body = `${JSON.stringify(line)}\n`
  const retryAfterMs = 'retryAfterMs' in line ? line.retryAfterMs : null
  res.writeHead(status, {
    'content-type': status === 200 ? 'application/x-ndjson; charset=utf-8' : 'application/json',
    'content-length': Buffer.byteLength(body),
    'cache-control': NO_STORE,
    ...(retryAfterMs !== null ? { 'retry-after': String(Math.ceil(retryAfterMs / 1000)) } : {}),
  })
  res.end(body)
}

function startLines(res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': NO_STORE,
    // Nothing may gather lines on the way: see `test-chat/plane.ts` for what each of these stops.
    'content-encoding': 'identity',
    'x-no-compression': '1',
    connection: 'keep-alive',
  })
  res.flushHeaders()
}

/**
 * The person as the runner's gate reads one: the feature, and that they signed in themselves, are what
 * the HUB says of this request. An administrator has no feature, so only the second tells one from
 * a token of theirs.
 * The hub's own gate is not enough, because it also admits a token scoped to an addon's routes, and
 * `ai-assist` serves no token.
 */
function capCallerOf(caller: Extract<DataPlaneCaller, { kind: 'person' }>): CapCaller {
  return {
    userId: caller.userId,
    isAdmin: caller.isAdmin,
    ...(caller.ownSession ? { interactive: true } : {}),
    features: caller.feature === null ? [] : [caller.feature],
    ...(caller.deviceBinding !== null ? { deviceBinding: caller.deviceBinding } : {}),
  }
}

/**
 * How the plane is served. `feature`: the hub lets in administrators and people who hold
 * `ai.assist`, the people `ai-assist` serves, and a token on the addon's routes, which the handler
 * refuses (`access: 'viewer'` would let in everybody who can
 * sign in, and tell the handler nothing about features). No opt-in for a share link or a device.
 */
export function chatPlaneOptions(deps: ChatPlaneDeps): AddonDataPlaneServeOptions {
  return {
    prefix: CHAT_PREFIX,
    access: 'authenticated',
    feature: AI_ASSIST_FEATURE,
    // The model may ask to read the home: the hub answers as the person, for this request only.
    actsForPerson: true,
    handler: createChatPlaneHandler(deps),
  }
}

export function createChatPlaneHandler(deps: ChatPlaneDeps): DataPlaneHandler {
  const { logger, runner } = deps
  const reading = new Map<string, number>()

  const readFor = async (userId: string, req: IncomingMessage) => {
    const now = reading.get(userId) ?? 0
    if (now >= MAX_BODIES_PER_PERSON) return null
    reading.set(userId, now + 1)
    try {
      return await readChatBody(req, CHAT_MAX_BODY_BYTES)
    } finally {
      const left = (reading.get(userId) ?? 1) - 1
      if (left <= 0) reading.delete(userId)
      else reading.set(userId, left)
    }
  }

  const answer = async (
    req: IncomingMessage,
    res: ServerResponse,
    caller: CapCaller,
    ticket: string | null,
    left: AbortController,
  ): Promise<void> => {
    const { userId } = caller
    const body = await readFor(userId, req)
    if (body === null) {
      logger.info('ai chat: two requests of this person are still being read', { meta: { userId } })
      return refuse(res, 200, { type: 'error', failure: 'busy' })
    }
    if (body.kind === 'too-big') {
      logger.info('ai chat: request body over the byte limit', { meta: { userId } })
      return refuse(res, 413, { type: 'error', failure: 'too-long' })
    }
    if (body.kind === 'invalid') {
      logger.warn('ai chat: a request that is not of the contract', {
        meta: { userId, why: body.why },
      })
      return refuse(res, 200, { type: 'error', failure: 'error' })
    }

    const writer = new LineWriter(res, {
      logger,
      pingMs: deps.pingMs ?? CHAT_PING_MS,
      stallMs: deps.stallMs ?? CHAT_STALL_MS,
      onCut: () => left.abort(),
    })
    res.once('close', () => writer.closed())
    let started = false
    const result = await runner.chat({
      caller,
      ticket,
      request: body.request,
      pictures: body.pictures,
      signal: left.signal,
      sink: {
        started: () => {
          started = true
          startLines(res)
          void writer.send({ type: 'phase', phase: 'thinking' })
        },
        writing: () => void writer.send({ type: 'phase', phase: 'writing' }),
        text: (delta) => writer.send({ type: 'text', delta }),
      },
    })
    if (result.status === 'done') {
      const { status: _status, ...done } = result
      await writer.send({ type: 'done', ...done })
    } else if (started) {
      await writer.send(errorLineOf(result))
    } else {
      return refuse(res, httpStatusOf(result), errorLineOf(result))
    }
    writer.end()
  }

  return async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'content-length': 0, 'cache-control': NO_STORE })
      res.end()
      return
    }
    const asking = dataPlaneCallerOf(req)
    if (asking.kind !== 'person') {
      logger.warn('ai chat refused: not a person', { meta: { caller: asking.kind } })
      refuse(res, 401, NOT_PERMITTED)
      return
    }
    const caller = capCallerOf(asking)
    if (!mayUse(caller)) {
      logger.warn('ai chat refused: a token, or a device credential', {
        ...(caller.deviceBinding !== undefined ? { tags: { deviceId: caller.deviceBinding } } : {}),
        meta: { userId: caller.userId },
      })
      refuse(res, 403, NOT_PERMITTED)
      return
    }
    // `close` comes for a client that left and for an answer that ended; only the first has
    // anything left to stop.
    const left = new AbortController()
    res.once('close', () => left.abort())
    try {
      await answer(req, res, caller, asking.ticket, left)
    } catch (err) {
      // The class only: a message can quote what was sent. A client that left mid-upload lands here.
      logger.warn('ai chat request ended without an answer', {
        meta: { userId: caller.userId, error: err instanceof Error ? err.name : 'unknown' },
      })
      left.abort()
      if (res.headersSent) res.end()
      else if (!res.destroyed) refuse(res, 200, { type: 'error', failure: 'error' })
    }
  }
}
