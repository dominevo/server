/**
 * A chat through the real model client to a provider on a real socket (planning#1563): the turns
 * as the provider receives them, and what happens to ITS connection when the person leaves.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLlmClient } from '../client/llm-client.js'
import { requestId } from './support/assist-world.js'
import { type ChatWorld, linesOf, makeChatWorld } from './support/chat-world.js'

const chunk = (delta: Record<string, unknown>, finish: string | null = null): string =>
  `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  return `http://127.0.0.1:${String(address.port)}/v1`
}

interface Provider {
  readonly baseUrl: string
  readonly bodies: unknown[]
}

async function provider(
  answer: (res: ServerResponse, req: IncomingMessage) => void,
): Promise<Provider> {
  const bodies: unknown[] = []
  const baseUrl = await listen(
    createServer((req, res) => {
      const pieces: Buffer[] = []
      req.on('data', (piece: Buffer) => pieces.push(piece))
      req.on('end', () => {
        bodies.push(JSON.parse(Buffer.concat(pieces).toString()))
        answer(res, req)
      })
    }),
  )
  return { baseUrl, bodies }
}

async function chatOn(baseUrl: string): Promise<ChatWorld> {
  const c = await makeChatWorld({ profile: { id: 'p', baseUrl }, client: createLlmClient() })
  cleanups.push(() => c.close())
  return c
}

const ask = () => ({
  requestId: requestId(),
  turns: [
    { role: 'person', text: 'one' },
    { role: 'assistant', text: 'two' },
    { role: 'person', text: 'three' },
  ],
  languages: ['en'],
  acceptedReach: 'hub-local',
})

describe('chat on the wire', () => {
  it('the provider receives the turns as separate messages, after the frame of the hub', async () => {
    const p = await provider((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(`${chunk({ content: 'four' })}${chunk({}, 'stop')}data: [DONE]\n\n`)
    })
    const c = await chatOn(p.baseUrl)
    expect((await linesOf(await c.post({ request: ask() }))).at(-1)).toMatchObject({ type: 'done' })
    expect(p.bodies).toEqual([
      expect.objectContaining({
        messages: [
          { role: 'system', content: expect.stringContaining('conversation with one person') },
          { role: 'user', content: 'one' },
          { role: 'assistant', content: 'two' },
          { role: 'user', content: 'three' },
        ],
      }),
    ])
  })

  /**
   * After an answer that was stopped, failed or never began, the app sends the next question right
   * after the last one. Some local chat templates refuse two turns of one role in a row.
   */
  it('turns of the same role that follow each other arrive as one message', async () => {
    const p = await provider((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(`${chunk({ content: 'four' })}${chunk({}, 'stop')}data: [DONE]\n\n`)
    })
    const c = await chatOn(p.baseUrl)
    const turns = [
      { role: 'person', text: 'one' },
      { role: 'assistant', text: 'two' },
      { role: 'assistant', text: 'and a half' },
      { role: 'person', text: 'three' },
      { role: 'person', text: 'four' },
      { role: 'person', text: 'five' },
    ]
    expect((await linesOf(await c.post({ request: { ...ask(), turns } }))).at(-1)).toMatchObject({
      type: 'done',
    })
    expect(p.bodies).toEqual([
      expect.objectContaining({
        messages: [
          { role: 'system', content: expect.any(String) },
          { role: 'user', content: 'one' },
          { role: 'assistant', content: 'two\n\nand a half' },
          { role: 'user', content: 'three\n\nfour\n\nfive' },
        ],
      }),
    ])
  })

  it('the reasoning of a model is never sent to the person', async () => {
    const p = await provider((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(
        `${chunk({ reasoning_content: 'SECRET-THOUGHT' })}${chunk({ content: 'four' })}${chunk({}, 'stop')}data: [DONE]\n\n`,
      )
    })
    const c = await chatOn(p.baseUrl)
    const text = await (await c.post({ request: ask() })).text()
    expect(text).toContain('four')
    expect(text).not.toContain('SECRET-THOUGHT')
  })

  it('a person who leaves closes the connection to the provider', async () => {
    let providerClosed = false
    const p = await provider((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(chunk({ content: 'one' }))
      res.on('close', () => {
        providerClosed = true
      })
    })
    const c = await chatOn(p.baseUrl)
    const leaving = new AbortController()
    const response = await c.post({ request: ask(), signal: leaving.signal })
    const reader = response.body?.getReader()
    let text = ''
    while (!text.includes('"delta"')) {
      const piece = await reader?.read()
      if (piece === undefined || piece.done) break
      text += Buffer.from(piece.value).toString()
    }
    expect(providerClosed).toBe(false)
    leaving.abort()
    await vi.waitFor(() => expect(providerClosed).toBe(true))
  })

  it('a provider that breaks off half way is an error, not a short answer', async () => {
    const p = await provider((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(chunk({ content: 'Half' }))
      setTimeout(() => res.destroy(), 30)
    })
    const c = await chatOn(p.baseUrl)
    const lines = await linesOf(await c.post({ request: ask() }))
    expect(lines).toContainEqual({ type: 'text', delta: 'Half' })
    expect(lines.at(-1)).toEqual({ type: 'error', failure: 'error' })
  })

  it('an error the provider writes into its stream is an error too, with its usage row', async () => {
    const p = await provider((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(chunk({ content: 'Half' }))
      const failure = { error: { message: 'overloaded', type: 'server_error' } }
      setTimeout(() => res.end(`data: ${JSON.stringify(failure)}\n\ndata: [DONE]\n\n`), 30)
    })
    const c = await chatOn(p.baseUrl)
    const lines = await linesOf(await c.post({ request: ask() }))
    expect(lines).toContainEqual({ type: 'text', delta: 'Half' })
    expect(lines.at(-1)).toEqual({ type: 'error', failure: 'error' })
    expect(await c.w.usage.rollupPeople({})).toHaveLength(1)
  })

  it('a redirect is not followed: the text stays where it was judged to go', async () => {
    const elsewhere = await provider((res) => res.end())
    const p = await provider((res) => {
      res.writeHead(307, { location: `${elsewhere.baseUrl}/chat/completions` })
      res.end()
    })
    const c = await chatOn(p.baseUrl)
    expect((await linesOf(await c.post({ request: ask() }))).at(-1)).toMatchObject({
      type: 'error',
    })
    expect(p.bodies).toHaveLength(1)
    expect(elsewhere.bodies).toHaveLength(0)
  })
})
