/** The hub's doors to read a home, for specs: a few functions, answered by a script. */
import type { McpCallForInput, McpCallForOutput, McpToolEntry } from '@dominevo/types'
import { CALLER_TICKET_HEADER } from '@dominevo/types'
import type { HomeFunctionsPort } from '../../assist/home-functions.js'
import type { LlmFunctionCall, StreamChunk } from '../../stream/model-stream.js'
import type { StreamScript } from './assist-world.js'
import { personHeaders } from './chat-world.js'

export const TICKET = 'ticket-SENTINEL'
export const withTicket = (userId = 'alice'): Record<string, string> => ({
  ...personHeaders(userId),
  [CALLER_TICKET_HEADER]: TICKET,
})

const tool = (name: string, data: McpToolEntry['data']): McpToolEntry => ({
  tool: name,
  path: `homeRead.${name}`,
  description: `Read ${name}.`,
  effect: 'read',
  toolset: 'ops',
  ...(data !== undefined ? { data } : {}),
  inputSchema: { type: 'object', properties: { room: { type: 'string' } } },
  preview: null,
  omit: [],
})

export const LIGHTS: McpCallForOutput = {
  status: 'ok',
  result: {
    about: { place: 'Kitchen', count: 1, atLeast: false },
    block: {
      type: 'devices',
      rows: [
        {
          deviceId: 4711,
          name: 'Table light',
          room: 'Kitchen',
          kind: 'light',
          state: 'on',
          reading: null,
        },
      ],
    },
    more: 0,
    hint: null,
    unread: null,
    credit: null,
  },
}

export interface HomePort extends HomeFunctionsPort {
  readonly asked: McpCallForInput[]
}

export function homePort(
  answer: (input: McpCallForInput) => Promise<McpCallForOutput> = async () => LIGHTS,
): HomePort {
  const asked: McpCallForInput[] = []
  return {
    asked,
    functionsFor: async () => ({
      status: 'ok',
      tools: [tool('home_devices', 'home'), tool('public_facts', 'public')],
    }),
    callFor: async (input) => {
      asked.push(input)
      return answer(input)
    },
  }
}

let minted = 0
export function wants(name: string, input: unknown = {}): LlmFunctionCall {
  minted += 1
  return { id: `call-${minted}`, name, input }
}

export type Round = readonly LlmFunctionCall[] | string

/** A model that asks for functions, round after round, and then says its text. */
export function rounds(...script: readonly Round[]): StreamScript {
  let at = 0
  return () => {
    const round = script[Math.min(at, script.length - 1)] ?? ''
    at += 1
    return {
      kind: 'open',
      chunks: (async function* (): AsyncGenerator<StreamChunk> {
        if (typeof round === 'string') yield { kind: 'token', text: round }
        else yield { kind: 'calls', calls: round, replay: { messages: [] } }
        yield { kind: 'end', inputTokens: 10, outputTokens: 5, truncated: false }
      })(),
    }
  }
}
