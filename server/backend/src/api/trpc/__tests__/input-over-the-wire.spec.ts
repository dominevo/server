/**
 * What the hub does with the input of a call, through the real adapters: tRPC's WebSocket handler on
 * a real socket built with the hub's own options, and the Fastify plugin.
 */
import { createServer, type Server } from 'node:http'
import { createTRPCClient, createWSClient, httpLink, wsLink } from '@trpc/client'
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify'
import { applyWSSHandler } from '@trpc/server/adapters/ws'
import Fastify, { type FastifyInstance } from 'fastify'
import SuperJSON from 'superjson'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { z } from 'zod'
import { API_SOCKET_MAX_MESSAGE_BYTES, API_SOCKET_OPTIONS } from '../api-socket-options.js'
import { MAX_NOTE_DEPTH } from '../input-note-paths.js'
import { inputTransformer, MAX_SHARED_PATHS } from '../input-transformer.js'
import { MAX_DATE_CHARS, MAX_TYPE_NOTES } from '../input-type-notes.js'
import type { TrpcContext } from '../trpc.context.js'
import { publicProcedure, trpcRouter } from '../trpc.middleware.js'

const HOST = '127.0.0.1'
const received: unknown[] = []

const router = trpcRouter({
  take: publicProcedure.input(z.unknown()).mutation(({ input }) => {
    received.push(input)
    return 'taken'
  }),
})
const createContext = (): TrpcContext => ({ user: null })

let http: Server
let wss: WebSocketServer
let fastify: FastifyInstance
let wsUrl: string
let httpUrl: string
const cleanups: (() => unknown)[] = []

beforeEach(async () => {
  received.length = 0
  http = createServer()
  wss = new WebSocketServer(API_SOCKET_OPTIONS)
  http.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (client) => wss.emit('connection', client, req))
  })
  applyWSSHandler({ wss, router, createContext })
  await new Promise<void>((resolve) => http.listen(0, HOST, resolve))
  const address = http.address()
  if (address === null || typeof address === 'string') throw new Error('not listening on TCP')
  wsUrl = `ws://${HOST}:${address.port}`
  fastify = Fastify({ bodyLimit: API_SOCKET_MAX_MESSAGE_BYTES })
  await fastify.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router, createContext },
  })
  httpUrl = `${await fastify.listen({ host: HOST, port: 0 })}/trpc`
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  for (const client of wss.clients) client.terminate()
  await new Promise((resolve) => http.close(resolve))
  await fastify.close()
})

/** Our own client, on each transport, with the serializer our apps use. */
function clientOver(transport: 'ws' | 'http') {
  if (transport === 'http') {
    return createTRPCClient<typeof router>({
      links: [httpLink({ url: httpUrl, transformer: SuperJSON })],
    })
  }
  const client = createWSClient({ url: wsUrl })
  cleanups.push(() => client.close())
  return createTRPCClient<typeof router>({ links: [wsLink({ client, transformer: SuperJSON })] })
}

type Wire = ReturnType<typeof SuperJSON.serialize>

interface Answer {
  readonly id: number | null
  readonly result?: unknown
  readonly error?: { readonly json: { readonly data: { readonly code: string; i18n?: unknown } } }
}

async function rawSocket(): Promise<WebSocket> {
  const socket = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject))
  return socket
}

const call = (id: number, input: unknown): unknown => ({
  id,
  method: 'mutation',
  params: { path: 'take', input },
})

/** Sends one message and waits for `count` answers on `socket`. */
function answersTo(socket: WebSocket, message: unknown, count: number): Promise<Answer[]> {
  return new Promise((resolve, reject) => {
    const answers: Answer[] = []
    socket.on('message', (data) => {
      answers.push(JSON.parse(String(data)))
      if (answers.length === count) resolve(answers)
    })
    socket.once('close', () => reject(new Error('the hub closed the socket')))
    socket.send(JSON.stringify(message))
  })
}

const day = new Date('2026-12-26T00:00:00.000Z')
const list = [1, 2, 3]
const defaults = { enabled: true, zones: ['a'] }
const bytes = new Uint8Array([1, 2])

describe.each(['ws', 'http'] as const)('an input our own client sends over %s', (transport) => {
  it.each([
    ['one date', { from: day, to: day }],
    ['one list', { left: list, right: list }],
    ['one default object', { cameras: [{ o: defaults }, { o: defaults }] }],
    ['one list of bytes', { a: bytes, b: bytes }],
    ['a key with a dot', { 'a.b': defaults, 'c\\d': defaults }],
  ])('that names %s twice arrives with both copies', async (_what, input) => {
    expect(SuperJSON.serialize(input).meta?.referentialEqualities).toBeDefined()
    await clientOver(transport).take.mutate(input)
    expect(received).toEqual([input])
  })

  it('arrives as two values, not one', async () => {
    await clientOver(transport).take.mutate({ left: list, right: list })
    const [input] = z.array(z.object({ left: z.unknown(), right: z.unknown() })).parse(received)
    expect(input?.left).not.toBe(input?.right)
  })

  it('keeps dates, bytes and undefined', async () => {
    const input = { day, bytes, none: undefined }
    await clientOver(transport).take.mutate(input)
    expect(received).toEqual([input])
    expect(received[0]).toHaveProperty('none')
  })
})

const omitted = new SuperJSON({ dedupe: true }).serialize({ from: list, to: list })
const deep = Array(MAX_NOTE_DEPTH + 1)
  .fill('a')
  .join('.')
const noted = (referentialEqualities: unknown): unknown => ({
  json: { a: { b: 1 }, c: null },
  meta: { v: 1, referentialEqualities },
})

const REFUSED: readonly (readonly [string, unknown, string])[] = [
  ['a copy left out', omitted, 'request.copy-left-out'],
  ['a copy of the root left out', noted([['c']]), 'request.copy-left-out'],
  ['a note that is not one', noted('a'), 'request.unreadable'],
  ['a note whose copies are not a list', noted({ a: 'c' }), 'request.unreadable'],
  ['a path that is not text', noted({ a: [1] }), 'request.unreadable'],
  ['a path that does not exist', noted({ a: ['z'] }), 'request.unreadable'],
  ['a path every object inherits', noted({ a: ['a.constructor'] }), 'request.unreadable'],
  ['the prototype as a path', noted({ a: ['__proto__'] }), 'request.unreadable'],
  ['a path with a broken escape', noted({ a: ['a\\b'] }), 'request.unreadable'],
  ['a path over the depth', noted({ a: [deep] }), 'request.unreadable'],
  [
    'more paths than the cap',
    noted({ a: Array(MAX_SHARED_PATHS).fill('a') }),
    'request.unreadable',
  ],
  [
    'types the decoder cannot apply',
    { json: { a: 1 }, meta: { v: 1, values: { a: ['no-such-type'] } } },
    'request.unreadable',
  ],
]

describe('an input the hub refuses', () => {
  it.each(REFUSED)('%s is a BAD_REQUEST on the socket, which stays open', async (_w, bad, code) => {
    const socket = await rawSocket()
    const good: Wire = SuperJSON.serialize({ ok: true })
    // In ONE message with another call, which must not go unanswered.
    const answers = await answersTo(socket, [call(1, bad), call(2, good)], 2)
    const refused = answers.find(({ id }) => id === 1)?.error?.json.data
    expect(refused).toMatchObject({ code: 'BAD_REQUEST', i18n: { code } })
    expect(answers.find(({ id }) => id === 2)).toHaveProperty('result')
    expect(received).toEqual([{ ok: true }])
    expect(socket.readyState).toBe(WebSocket.OPEN)
  })

  it.each(REFUSED)('%s is a BAD_REQUEST over HTTP', async (_what, bad, code) => {
    const answer = await fetch(`${httpUrl}/take`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(bad),
    })
    expect(answer.status).toBe(400)
    expect(await answer.json()).toMatchObject({ error: { json: { data: { i18n: { code } } } } })
    expect(received).toEqual([])
  })
})

/** Sends `bad` to `take`; `null` when it was accepted, else the code it was refused with. */
async function refusalOver(transport: 'ws' | 'http', bad: unknown): Promise<unknown> {
  const data = z.object({
    error: z.object({ json: z.object({ data: z.object({ i18n: z.unknown() }) }) }).optional(),
  })
  if (transport === 'ws') {
    const [answer] = await answersTo(await rawSocket(), call(1, bad), 1)
    return data.parse(answer).error?.json.data.i18n ?? null
  }
  const answer = await fetch(`${httpUrl}/take`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(bad),
  })
  return data.parse(await answer.json()).error?.json.data.i18n ?? null
}

const typed = (json: unknown, values: unknown): unknown => ({ json, meta: { v: 1, values } })
const members = (count: number, of: (i: number) => readonly [string, unknown]): unknown =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => of(i)))
const steps = (count: number): string => Array(count).fill('a').join('.')

describe.each(['ws', 'http'] as const)('a type note that does not fit, over %s', (transport) => {
  const nested = (depth: number): unknown => {
    let json: unknown = null
    for (let i = 0; i < depth; i += 1) json = { a: json }
    return typed(json, { [steps(depth)]: ['undefined'] })
  }
  it.each<readonly [string, unknown]>([
    [
      'more notes than the cap',
      typed(
        Array(MAX_TYPE_NOTES + 1).fill(null),
        members(MAX_TYPE_NOTES + 1, (i) => [`${i}`, ['undefined']]),
      ),
    ],
    [
      'two notes for one place',
      typed({ a: { b: null } }, { 'a.b': ['undefined'], a: { b: ['undefined'] } }),
    ],
    ['bytes that are one number', typed({ a: 5 }, { a: [['typed-array', 'Uint8Array']] })],
    ['a note over the depth', nested(MAX_NOTE_DEPTH + 1)],
    ['a place that does not exist', typed({ a: null }, { b: ['undefined'] })],
    ['a place every object inherits', typed({ a: null }, { 'a.constructor': ['undefined'] })],
    ['the length of a list', typed([null], { length: ['undefined'] })],
    ['another spelling of an index', typed([null], { '00': ['undefined'] })],
    ['a value under undefined', typed({ a: 1 }, { a: ['undefined'] })],
    ['a number that JSON can write', typed({ a: '12' }, { a: ['number'] })],
    ['a date that is a number', typed({ a: 5 }, { a: ['Date'] })],
    ['a long date', typed({ a: '1'.repeat(MAX_DATE_CHARS + 1) }, { a: ['Date'] })],
    ['a pattern', typed({ a: '/a/' }, { a: ['regexp'] })],
    ['a bigint', typed({ a: '1' }, { a: ['bigint'] })],
    ['a web address', typed({ a: 'http://a.test/' }, { a: ['URL'] })],
    ['a set', typed({ a: [1] }, { a: ['set'] })],
    ['a map', typed({ a: [[1, 2]] }, { a: ['map'] })],
    ['an error', typed({ a: { name: 'Error', message: '' } }, { a: ['Error'] })],
    [
      'a note inside bytes already converted',
      typed({ a: [null] }, { a: [['typed-array', 'Uint8Array']], 'a.0': ['undefined'] }),
    ],
    ['bytes that are not numbers', typed({ a: [[1]] }, { a: [['typed-array', 'Uint8Array']] })],
    ['an array type there is not', typed({ a: [1] }, { a: [['typed-array', 'constructor']] })],
    ['a class', typed({ a: {} }, { a: [['class', 'A']] })],
    ['a symbol', typed({ a: 'A' }, { a: [['symbol', 'A']] })],
    ['a custom type', typed({ a: 'A' }, { a: [['custom', 'A']] })],
    ['a note that is text', typed({ a: 'A' }, 'Date')],
    ['a note with nothing in it', typed({ a: 'A' }, { a: [] })],
  ])('%s is refused', async (_what, bad) => {
    expect(await refusalOver(transport, bad)).toMatchObject({ code: 'request.unreadable' })
    expect(received).toEqual([])
  })
})

const LEGITIMATE: readonly (readonly [string, unknown])[] = [
  ['nothing at all', undefined],
  ['a date', { at: day }],
  ['a date far away', { at: new Date(8.64e15) }],
  ['a date that is none', { at: new Date(Number.NaN) }],
  ['an undefined field and element', { a: undefined, b: [undefined, 1] }],
  ['the numbers JSON cannot write', [Number.NaN, Infinity, -Infinity, -0, 0, 1.5]],
  [
    'every kind of number list',
    [
      Int8Array,
      Uint8Array,
      Int16Array,
      Uint16Array,
      Int32Array,
      Uint32Array,
      Float32Array,
      Float64Array,
      Uint8ClampedArray,
    ].map((Kind) => new Kind([1, 2])),
  ],
  ['a number list with a NaN', new Float32Array([Number.NaN, 1])],
  [
    'keys with dots, slashes and nothing',
    { 'a.b': new Date(1), 'c\\d': { '': new Date(2) }, '': undefined },
  ],
  ['a long list of dates', Array.from({ length: 30_000 }, (_, i) => ({ at: new Date(i) }))],
  ['a long list of undefined fields', Array.from({ length: 50_000 }, () => ({ a: undefined }))],
  ['a photo', { bytes: new Uint8Array(300_000).fill(7) }],
]

describe.each(['ws', 'http'] as const)('a type our own serializer notes, over %s', (transport) => {
  it.each(LEGITIMATE)('%s arrives as before', async (_what, input) => {
    const sent: Wire = JSON.parse(JSON.stringify(SuperJSON.serialize(input)))
    await clientOver(transport).take.mutate(input)
    expect(received).toStrictEqual([SuperJSON.deserialize(sent)])
  })

  it.each<readonly [string, unknown, unknown]>([
    [
      'no version',
      { json: { a: { at: '2026-12-26' } }, meta: { values: { 'a.at': ['Date'] } } },
      { a: { at: day } },
    ],
    ['only a value', { json: null, meta: { values: ['undefined'], v: 1 } }, undefined],
    ['no notes', { json: { a: null } }, { a: null }],
    ['empty notes', { json: { a: null }, meta: null }, { a: null }],
  ])('a body written by hand with %s is read', async (_what, body, input) => {
    expect(await refusalOver(transport, body)).toBeNull()
    expect(received).toStrictEqual([input])
  })
})

describe('a message over the size the socket takes', () => {
  it('closes that socket with 1009 and runs nothing; the next one is served', async () => {
    const socket = await rawSocket()
    const closed = new Promise<number>((resolve) => socket.once('close', resolve))
    socket.on('error', () => undefined)
    socket.send(Buffer.alloc(API_SOCKET_MAX_MESSAGE_BYTES + 1, 0x20), { binary: false })
    expect(await closed).toBe(1009)
    expect(received).toEqual([])
    await clientOver('ws').take.mutate({ ok: true })
    expect(received).toEqual([{ ok: true }])
  })
})

it('the answers are written by the same serializer as before', () => {
  expect(inputTransformer.output.serialize({ day, map: new Map([['k', day]]) })).toEqual(
    SuperJSON.serialize({ day, map: new Map([['k', day]]) }),
  )
})
