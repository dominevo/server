/**
 * Functions on the wire (planning#1665): the real model client against a provider on a real socket.
 * What the provider receives is what makes a model able to use them, and it is asserted, not trusted.
 *
 * Disarm checks: `functionsFor` left out of the request; the steps left out of the messages; the
 * library's own answer to a bad call kept beside ours.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createLlmClient } from '../client/llm-client.js'
import { requestId } from './support/assist-world.js'
import { linesOf, makeChatWorld } from './support/chat-world.js'
import { type HomePort, homePort, withTicket } from './support/home-port.js'

const BodySchema = z.object({
  messages: z.array(
    z.object({
      role: z.string(),
      content: z.string().nullish(),
      tool_call_id: z.string().optional(),
      tool_calls: z.array(z.object({ id: z.string() })).optional(),
    }),
  ),
  tools: z.array(z.object({ function: z.object({ name: z.string() }) })).optional(),
  tool_choice: z.string().optional(),
})
type Body = z.infer<typeof BodySchema>

const chunk = (delta: Record<string, unknown>, finish: string | null = null): string =>
  `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
const says = (text: string) => `${chunk({ content: text })}${chunk({}, 'stop')}data: [DONE]\n\n`
const calls = (...asked: readonly { id: string; name: string; args: string }[]) =>
  `${chunk({
    tool_calls: asked.map(({ id, name, args }, index) => ({
      index,
      id,
      type: 'function',
      function: { name, arguments: args },
    })),
  })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

async function talk(home: HomePort, answers: readonly (string | number)[]) {
  const bodies: Body[] = []
  const server = createServer((req, res) => {
    const pieces: Buffer[] = []
    req.on('data', (piece: Buffer) => pieces.push(piece))
    req.on('end', () => {
      bodies.push(BodySchema.parse(JSON.parse(Buffer.concat(pieces).toString())))
      const answer = answers[bodies.length - 1] ?? 500
      if (typeof answer === 'number') {
        res.writeHead(answer, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'm does not support tools' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(answer)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const c = await makeChatWorld({
    profile: { id: 'p', baseUrl: `http://127.0.0.1:${String(address.port)}/v1` },
    client: createLlmClient(),
    home,
  })
  closers.push(() => c.close())
  const response = await c.post({
    headers: withTicket(),
    request: {
      requestId: requestId(),
      turns: [{ role: 'person', text: 'Which lights are on?' }],
      languages: ['en'],
      acceptedReach: 'hub-local',
    },
  })
  const lines = await linesOf(response)
  const text = lines.map((l) => (l['type'] === 'text' ? String(l['delta']) : '')).join('')
  return { bodies, text }
}

describe('functions on the wire', () => {
  it('are offered, and what they answered goes back beside the call that asked', async () => {
    const home = homePort()
    const { bodies, text } = await talk(home, [
      calls({ id: 'one', name: 'home_devices', args: '{"room":"kitchen"}' }),
      says('The table light.'),
    ])
    expect(text).toBe('The table light.')
    expect(home.asked[0]?.input).toEqual({ room: 'kitchen' })
    expect(bodies[0]?.tools?.map((t) => t.function.name)).toEqual([
      'home_devices',
      'home_switch',
      'public_facts',
      'not_covered',
    ])
    expect(bodies[0]?.tool_choice).toBe('auto')
    const [system, person, asked, answered] = bodies[1]?.messages ?? []
    expect([system?.role, person?.role]).toEqual(['system', 'user'])
    expect(asked).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'one' }] })
    expect(answered).toMatchObject({ role: 'tool', tool_call_id: 'one' })
    expect(answered?.content).toContain('Table light')
  })

  it('a call written badly is answered once, and not run', async () => {
    const home = homePort()
    const { bodies, text } = await talk(home, [
      calls(
        { id: 'one', name: 'home_devices', args: '{"room":' },
        { id: 'two', name: 'turn_off_alarm', args: '{}' },
      ),
      says('Sorry.'),
    ])
    expect(text).toBe('Sorry.')
    expect(home.asked.map((call) => call.tool)).not.toContain('turn_off_alarm')
    const answered = (bodies[1]?.messages ?? []).filter((m) => m.role === 'tool')
    expect(answered.map((m) => m.tool_call_id)).toEqual(['one', 'two'])
  })

  it('a service that refuses functions is asked again without them', async () => {
    const { bodies, text } = await talk(homePort(), [400, says('Plain.')])
    expect(text).toBe('Plain.')
    expect(bodies.map((body) => body.tools === undefined)).toEqual([false, true])
  })
})
