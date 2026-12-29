/**
 * A stand-in for the online services people link accounts with (planning#1699). It answers in place
 * of the network, on the addresses the hub has for them, and remembers what it was asked and with
 * which key. No request leaves the process, and every key in a spec is made up.
 */
import { EventEmitter } from 'node:events'
import type { ConnectImpl } from '../../client/connect-probe.js'

export interface ServiceCall {
  readonly url: string
  readonly key: string | null
  readonly redirect: string | undefined
  readonly body: string
}

export interface ServiceAnswer {
  readonly status: number
  readonly body: string
  readonly headers?: Readonly<Record<string, string>>
}

/** What a chat request gets: an answer, or a stream that says `first` and then waits to be stopped. */
export type ChatAnswer = ServiceAnswer | { readonly holds: string }

export interface FakeService {
  readonly wire: { readonly fetchImpl: typeof fetch; readonly connectImpl: ConnectImpl }
  readonly calls: ServiceCall[]
  /** Set to change what it does from here on. `null` = nobody answers. */
  onList: (call: ServiceCall) => ServiceAnswer | null | Promise<ServiceAnswer | null>
  onChat: (call: ServiceCall) => ChatAnswer | null | Promise<ChatAnswer | null>
  chats(): readonly ServiceCall[]
}

/** The keys it takes; any other is refused with a text that repeats it, as real services do. */
export const GOOD_KEY = 'sk-made-up-good-0001'
export const OTHER_GOOD_KEY = 'sk-made-up-good-0002'
export const BAD_KEY = 'sk-made-up-refused-9999'
const TAKEN = new Set([GOOD_KEY, OTHER_GOOD_KEY])

export const refusesKey = (key: string | null): ServiceAnswer => ({
  status: 401,
  body: JSON.stringify({ error: { message: `Incorrect API key provided: ${key ?? ''}.` } }),
})

export const MODELS = ['mistral-small-latest', 'mistral-large-latest', 'mistral-embed', 'brand-new']
const listOf = (ids: readonly string[]): ServiceAnswer => ({
  status: 200,
  body: JSON.stringify({ data: ids.map((id) => ({ id })) }),
})
export const lists = listOf

const sse = (events: readonly unknown[]): string =>
  `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`
const piece = (content: string, finish: string | null = null) => ({
  id: 'c',
  object: 'chat.completion.chunk',
  created: 1,
  model: 'm',
  choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: finish }],
})
export const saysText = (text: string): ServiceAnswer => ({
  status: 200,
  headers: { 'content-type': 'text/event-stream' },
  body: sse([piece(text), piece('', 'stop')]),
})

function keyIn(headers: Headers): string | null {
  const bearer = headers.get('authorization')
  return (
    bearer?.replace(/^Bearer /, '') ?? headers.get('x-api-key') ?? headers.get('x-goog-api-key')
  )
}

function held(first: string, signal: AbortSignal | null | undefined): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(piece(first))}\n\n`))
      signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true })
    },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
}

/** A socket that opens at once. */
const connects: ConnectImpl = () => {
  const socket = new EventEmitter()
  setImmediate(() => socket.emit('connect'))
  return Object.assign(socket, { destroy: () => undefined })
}

export function makeFakeService(): FakeService {
  const calls: ServiceCall[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    const call: ServiceCall = {
      url,
      key: keyIn(new Headers(init?.headers)),
      redirect: init?.redirect,
      body: typeof init?.body === 'string' ? init.body : '',
    }
    calls.push(call)
    const asksModel = url.endsWith('/chat/completions')
    const answer = await (asksModel ? service.onChat(call) : service.onList(call))
    if (answer === null) throw new TypeError('fetch failed')
    if ('holds' in answer) return held(answer.holds, init?.signal)
    return new Response(answer.body, { status: answer.status, headers: { ...answer.headers } })
  }
  const service: FakeService = {
    wire: { fetchImpl, connectImpl: connects },
    calls,
    onList: ({ key }) => (key !== null && TAKEN.has(key) ? listOf(MODELS) : refusesKey(key)),
    onChat: ({ key }) =>
      key !== null && TAKEN.has(key) ? saysText('From my account.') : refusesKey(key),
    chats: () => calls.filter(({ url }) => url.endsWith('/chat/completions')),
  }
  return service
}
