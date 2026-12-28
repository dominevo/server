/**
 * Counts each call of a model against the account it goes to (planning#1665). It sits between the
 * library and the wire, so a second attempt of the library is a second use, and a round of functions
 * is one more: exactly what the service counts.
 */
import { APICallError, type LanguageModelMiddleware, wrapLanguageModel } from 'ai'
import type { AnswerHeaders } from '../quota/answer-headers.js'
import type { QuotaHold, QuotaUse } from '../quota/quota-book.js'

/** The account of one profile. `begin` throws when it may not be used now. */
export interface ModelMeter {
  begin(atMost: QuotaUse): Promise<QuotaHold>
}

export type WrappableModel = Parameters<typeof wrapLanguageModel>[0]['model']
type GenerateWrap = NonNullable<LanguageModelMiddleware['wrapGenerate']>
type StreamWrap = NonNullable<LanguageModelMiddleware['wrapStream']>
type CallParams = Parameters<GenerateWrap>[0]['params']
type StreamPart =
  Awaited<ReturnType<StreamWrap>>['stream'] extends ReadableStream<infer T> ? T : never
type CallUsage = Extract<StreamPart, { type: 'finish' }>['usage']

/** Fewer characters to a token than any language the hub speaks needs: an estimate that is too high. */
const CHARS_PER_TOKEN = 2
/** What the largest picture the hub sends may cost. */
const TOKENS_PER_FILE = 3000
/** What an answer may cost when nobody bounded it. */
const UNBOUNDED_ANSWER_TOKENS = 4096

/** The most a call can cost, before it is made. */
export function mostOf({ prompt, tools, maxOutputTokens }: CallParams): QuotaUse {
  let files = 0
  const text = JSON.stringify([prompt, tools ?? []], (_key, value: unknown) => {
    if (typeof value !== 'object' || value === null || !('type' in value)) return value
    if (value.type !== 'file') return value
    files += 1
    return ''
  })
  return {
    requests: 1,
    tokens:
      Math.ceil(text.length / CHARS_PER_TOKEN) +
      files * TOKENS_PER_FILE +
      (maxOutputTokens ?? UNBOUNDED_ANSWER_TOKENS),
  }
}

/** `null` = the service did not say what it cost. */
function costOf(usage: CallUsage | undefined): QuotaUse | null {
  const input = usage?.inputTokens.total
  const output = usage?.outputTokens.total
  return input === undefined || output === undefined
    ? null
    : { requests: 1, tokens: input + output }
}

function headersOf(
  headers: Readonly<Record<string, string | undefined>> | undefined,
): AnswerHeaders {
  return Object.fromEntries(
    Object.entries(headers ?? {}).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value]],
    ),
  )
}

/** The call failed: what the account knows of it. */
async function failed(hold: QuotaHold, error: unknown): Promise<void> {
  if (!APICallError.isInstance(error) || error.statusCode === undefined) {
    // No answer came back, which does not say that nothing was used.
    await hold.settle(null, {})
    return
  }
  const headers = headersOf(error.responseHeaders)
  if (error.statusCode === 429) await hold.tooMany(headers)
  // Turned away before a word: one request, and no tokens.
  else await hold.settle({ requests: 1, tokens: 0 }, headers)
}

export function meteredModel(
  model: WrappableModel,
  meter: ModelMeter,
): ReturnType<typeof wrapLanguageModel> {
  const wrapGenerate: GenerateWrap = async ({ doGenerate, params }) => {
    const hold = await meter.begin(mostOf(params))
    try {
      const result = await doGenerate()
      await hold.settle(costOf(result.usage), headersOf(result.response?.headers))
      return result
    } catch (error) {
      await failed(hold, error)
      throw error
    }
  }
  const wrapStream: StreamWrap = async ({ doStream, params }) => {
    const hold = await meter.begin(mostOf(params))
    try {
      const result = await doStream()
      const headers = headersOf(result.response?.headers)
      // A stream that is cut has no `finish`: the most it could cost stays counted.
      const counted = new TransformStream<StreamPart, StreamPart>({
        transform: async (part, controller) => {
          if (part.type === 'finish') await hold.settle(costOf(part.usage), headers)
          controller.enqueue(part)
        },
      })
      return { ...result, stream: result.stream.pipeThrough(counted) }
    } catch (error) {
      await failed(hold, error)
      throw error
    }
  }
  return wrapLanguageModel({ model, middleware: { wrapGenerate, wrapStream } })
}
