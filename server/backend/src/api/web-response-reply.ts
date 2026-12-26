/**
 * Keep the status and the headers of a web `Response` through the compressor.
 *
 * tRPC answers a call with a web `Response`. Fastify takes its status and
 * headers when it sends it, but `@fastify/compress` replaces the payload with
 * `payload.body` before that (its `onSend`), so a compressed answer went out as
 * a 200 with no content type whatever the call said (planning#1657).
 *
 * The parts are moved onto the reply before the compressor runs, and the body
 * goes on as a plain stream: Fastify then has no `Response` left to read a
 * second time, which would send a cookie twice.
 *
 * A request kept out of the compressor (`sse-no-compression.ts`) is left alone:
 * nothing replaces its payload.
 */
import { Readable } from 'node:stream'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

/** Register BEFORE the compressor. */
export function registerWebResponseReply(fastify: FastifyInstance): void {
  fastify.addHook('onSend', async (request, reply, payload) =>
    unwrapWebResponse(request, reply, payload),
  )
}

function unwrapWebResponse(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
): unknown {
  if (!(payload instanceof Response)) return payload
  if (request.headers['x-no-compression'] !== undefined) return payload
  reply.code(payload.status)
  payload.headers.forEach((value, name) => {
    reply.header(name, value)
  })
  const body: NodeReadableStream | null = payload.body
  return body === null ? null : Readable.fromWeb(body)
}
