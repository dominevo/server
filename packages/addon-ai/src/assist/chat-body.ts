/**
 * A chat's request as it travels: `multipart/form-data` with the part `request` and one part per
 * picture (planning#1563). Read whole into memory under a bound, checked against the contract, and
 * refused by CODES: what a check complains about can quote what a person wrote.
 */
import type { IncomingMessage } from 'node:http'
import { type ChatRequest, ChatRequestSchema } from './chat-contract.js'

/** The bytes of each picture, by the name its turn gives it. */
export type ChatPictures = ReadonlyMap<string, Uint8Array<ArrayBuffer>>

export type ChatBody =
  | {
      readonly kind: 'ok'
      readonly request: ChatRequest
      readonly pictures: ChatPictures
    }
  | { readonly kind: 'too-big' }
  /** `why`: codes and field names of the contract, never a value. */
  | { readonly kind: 'invalid'; readonly why: string }

async function bytesOf(req: IncomingMessage, max: number): Promise<Buffer<ArrayBuffer> | null> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    total += piece.byteLength
    if (total > max) return null
    chunks.push(piece)
  }
  return Buffer.concat(chunks)
}

async function formOf(contentType: string, bytes: Buffer<ArrayBuffer>): Promise<FormData | null> {
  try {
    return await new Response(bytes, { headers: { 'content-type': contentType } }).formData()
  } catch {
    // The parser's message can quote the body.
    return null
  }
}

function jsonOf(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

export async function readChatBody(req: IncomingMessage, maxBytes: number): Promise<ChatBody> {
  const contentType = req.headers['content-type'] ?? ''
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    return { kind: 'invalid', why: 'content-type' }
  }
  const declared = Number(req.headers['content-length'] ?? 0)
  if (declared > maxBytes) return { kind: 'too-big' }
  const bytes = await bytesOf(req, maxBytes)
  if (bytes === null) return { kind: 'too-big' }
  const form = await formOf(contentType, bytes)
  if (form === null) return { kind: 'invalid', why: 'form' }

  const [part, ...more] = form.getAll('request')
  if (typeof part !== 'string' || more.length > 0) return { kind: 'invalid', why: 'request-part' }
  const parsed = ChatRequestSchema.safeParse(jsonOf(part))
  if (!parsed.success) {
    const why = parsed.error.issues.map((i) => `${i.code}@${i.path.join('.')}`).slice(0, 8)
    return { kind: 'invalid', why: why.join(' ') }
  }

  const named = parsed.data.turns.flatMap((turn) => turn.images ?? [])
  const sent = [...form.keys()].filter((name) => name !== 'request')
  const wanted = new Set(named)
  const oneEach = wanted.size === named.length && new Set(sent).size === sent.length
  if (!oneEach || sent.length !== named.length || !sent.every((name) => wanted.has(name))) {
    return { kind: 'invalid', why: 'pictures-and-names' }
  }
  const pictures = new Map<string, Uint8Array<ArrayBuffer>>()
  for (const name of named) {
    const picture = form.get(name)
    if (picture === null || typeof picture === 'string') {
      return { kind: 'invalid', why: 'picture-part' }
    }
    pictures.set(name, new Uint8Array(await picture.arrayBuffer()))
  }
  return { kind: 'ok', request: parsed.data, pictures }
}
