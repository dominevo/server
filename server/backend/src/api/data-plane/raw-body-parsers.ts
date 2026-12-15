/**
 * Content types whose request body the hub leaves UNREAD on a data-plane route.
 *
 * The addon reverse-proxy (`proxyToUpstream`) pipes `request.raw` upstream, but
 * Fastify's default parsers would drain it first (or refuse an unknown type with
 * 415), so the addon would receive an empty body or never be reached. A
 * passthrough parser leaves the raw stream intact for piping. No effect on JSON
 * API routes.
 *
 * - `application/octet-stream`: data-plane POST clients, e.g. the app log
 *   shipper to stream-broker `clientlog`.
 * - `image/png`: the bucket / group image upload PUT (planning#1281); the image
 *   plane stores PNG only.
 */
import type { FastifyInstance } from 'fastify'

export const RAW_BODY_CONTENT_TYPES: readonly string[] = ['application/octet-stream', 'image/png']

export function registerRawBodyParsers(fastify: FastifyInstance): void {
  for (const contentType of RAW_BODY_CONTENT_TYPES) {
    fastify.addContentTypeParser(contentType, (_req, _payload, done) => done(null, undefined))
  }
}
