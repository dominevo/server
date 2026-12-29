/**
 * The chat route for specs: the REAL plane handler, runner, gates and stores on a loopback server,
 * asked over a real socket. Only the hub's own part is written by hand: the caller headers it puts
 * on a request after it verified who is asking.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  AI_ASSIST_FEATURE,
  type AiAssistAvailability,
  type AiAssistCandidate,
  type AiAssistDestinationMark,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_FEATURE_HEADER,
  CALLER_IS_ADMIN_HEADER,
  CALLER_OWN_SESSION_HEADER,
  CALLER_USER_ID_HEADER,
} from '@dominevo/types'
import { createChatPlaneHandler } from '../../assist/chat-plane.js'
import type { StreamChunk } from '../../stream/model-stream.js'
import {
  ALICE,
  type AssistWorld,
  type AssistWorldOptions,
  makeAssistWorld,
  type StreamScript,
} from './assist-world.js'

export interface ChatRequestBody {
  readonly requestId: string
  readonly instructions?: string
  readonly turns: readonly {
    readonly role: string
    readonly text: string
    readonly images?: readonly string[]
  }[]
  readonly languages: readonly string[]
  readonly maxOutputChars?: number
  readonly acceptedReach: string
  readonly model?: string
  readonly accepted?: readonly AiAssistDestinationMark[]
  readonly acceptedImages?: readonly AiAssistDestinationMark[]
}

export interface ChatPost {
  readonly request?: unknown
  readonly images?: Readonly<Record<string, Uint8Array>>
  readonly headers?: Readonly<Record<string, string>>
  readonly signal?: AbortSignal
  /** Sent as it is, in place of the built body. */
  readonly raw?: { readonly contentType: string; readonly body: string }
}

export interface ChatWorld {
  readonly w: AssistWorld
  readonly url: string
  post(input: ChatPost): Promise<Response>
  close(): Promise<void>
}

export const personHeaders = (userId: string): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: userId,
  [CALLER_IS_ADMIN_HEADER]: '0',
  [CALLER_FEATURE_HEADER]: AI_ASSIST_FEATURE,
  [CALLER_OWN_SESSION_HEADER]: '1',
})
/** An administrator, who needs no feature: signed in themselves, or a token of theirs. */
export const adminHeaders = (
  userId: string,
  by: 'session' | 'token' = 'session',
): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: userId,
  [CALLER_IS_ADMIN_HEADER]: '1',
  ...(by === 'session' ? { [CALLER_OWN_SESSION_HEADER]: '1' } : {}),
})
/** A token made by this user: the hub names the user and no feature. */
export const tokenHeaders = (userId: string): Record<string, string> => ({
  [CALLER_USER_ID_HEADER]: userId,
  [CALLER_IS_ADMIN_HEADER]: '0',
})
export const deviceHeaders = (userId: string): Record<string, string> => ({
  ...personHeaders(userId),
  [CALLER_DEVICE_BINDING_HEADER]: '7',
})

/** The body the app builds: the part `request` first, then one part per picture. */
export function chatBody(
  request: unknown,
  images: Readonly<Record<string, Uint8Array>> = {},
): { readonly contentType: string; readonly bytes: Buffer<ArrayBuffer> } {
  const boundary = 'dominevo-chat-00000000-0000-4000-8000-00000000abcd'
  const parts: Buffer[] = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="request"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(request)}\r\n`,
    ),
  ]
  for (const [name, bytes] of Object.entries(images)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${name}.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      Buffer.from(bytes),
      Buffer.from('\r\n'),
    )
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { contentType: `multipart/form-data; boundary=${boundary}`, bytes: Buffer.concat(parts) }
}

/** The pair a person's yes is kept as. */
export function markOf(candidate: AiAssistCandidate): AiAssistDestinationMark {
  return { destinationId: candidate.destinationId, usesYourData: candidate.usesYourData }
}

/** One destination a person said yes to, which does not use what it is sent. */
export const yes = (destinationId: string): AiAssistDestinationMark[] => [
  { destinationId, usesYourData: false },
]

/** Where a conversation would go, in order. */
export function textOf(availability: AiAssistAvailability): readonly AiAssistCandidate[] {
  return availability.state === 'available' ? (availability.chat?.text ?? []) : []
}

/** A yes for everything a conversation may go to now. */
export async function yesTo({ w }: Pick<ChatWorld, 'w'>): Promise<AiAssistDestinationMark[]> {
  return textOf(await w.provider.getAvailability({ caller: ALICE })).map(markOf)
}

export async function makeChatWorld(
  options: AssistWorldOptions & { readonly pingMs?: number } = {},
): Promise<ChatWorld> {
  const { pingMs, ...world } = options
  const w = await makeAssistWorld(world)
  const handler = createChatPlaneHandler({
    runner: w.runner,
    logger: w.logger,
    ...(pingMs !== undefined ? { pingMs } : {}),
  })
  const server = createServer((req, res) => {
    void handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const url = `http://127.0.0.1:${String(address.port)}/`
  return {
    w,
    url,
    post: (input) => {
      const built =
        input.raw === undefined
          ? chatBody(input.request, input.images)
          : { contentType: input.raw.contentType, bytes: Buffer.from(input.raw.body) }
      return fetch(url, {
        method: 'POST',
        headers: {
          'content-type': built.contentType,
          ...(input.headers ?? personHeaders('alice')),
        },
        body: built.bytes,
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      })
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** The lines of an answer, each parsed on its own. */
export async function linesOf(response: Response): Promise<Record<string, unknown>[]> {
  const text = await response.text()
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line): Record<string, unknown> => JSON.parse(line))
}

/** A model that says these pieces and ends. */
export function says(
  pieces: readonly string[],
  end: { inputTokens: number; outputTokens: number; truncated: boolean } = {
    inputTokens: 30,
    outputTokens: 12,
    truncated: false,
  },
): StreamScript {
  return () => ({
    kind: 'open',
    chunks: (async function* (): AsyncGenerator<StreamChunk> {
      for (const text of pieces) yield { kind: 'token', text }
      yield { kind: 'end', ...end }
    })(),
  })
}

export interface HeldModel {
  readonly script: StreamScript
  /** Aborted when the hub told the model to stop. */
  readonly signals: AbortSignal[]
}

/** A model that says `first` and then nothing, and does not even notice that it was told to stop. */
export function saysThenHangs(first: readonly string[]): HeldModel {
  const signals: AbortSignal[] = []
  return {
    signals,
    script: (request) => {
      signals.push(request.signal)
      return {
        kind: 'open',
        chunks: (async function* (): AsyncGenerator<StreamChunk> {
          for (const text of first) yield { kind: 'token', text }
          await new Promise<never>(() => undefined)
        })(),
      }
    },
  }
}
