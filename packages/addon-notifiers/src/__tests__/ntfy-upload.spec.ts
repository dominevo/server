/**
 * A picture uploaded to ntfy takes the body of the request, so the text travels in headers
 * (planning#1614). The request goes out through the real HTTP sender to a server on this machine,
 * which reads a header as ntfy does: RFC 2047 words are decoded, anything else is taken as it is.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { Notification } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sendHttpPlan } from '../http.js'
import { messageOf, sendBlocks } from './support/blocks-world.js'

interface Received {
  readonly headers: IncomingHttpHeaders
  readonly body: Buffer
}

let server: Server
let serverUrl = ''
let received: Received[] = []

beforeEach(async () => {
  received = []
  server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      received.push({ headers: request.headers, body: Buffer.concat(chunks) })
      response.end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  serverUrl = `http://127.0.0.1:${address.port}`
})

afterEach(() => new Promise((resolve) => server.close(resolve)))

const BYTES = new Uint8Array([1, 2, 3, 4])

async function upload(
  notification: Notification,
  { name = 'a.jpg', tags = [] }: { readonly name?: string; readonly tags?: readonly string[] } = {},
): Promise<Received> {
  await sendBlocks(
    'ntfy',
    {
      ...notification,
      attachments: [{ mediaType: 'image', bytes: BYTES, mime: 'image/jpeg', name }],
    },
    { config: { serverUrl, tags }, httpSend: sendHttpPlan },
  )
  const [request] = received
  if (request === undefined) throw new Error('nothing arrived')
  return request
}

const headerOf = ({ headers }: Received, name: string): string =>
  String(headers[name] ?? '').replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, word: string) =>
    Buffer.from(word, 'base64').toString('utf8'),
  )

describe('a list beside a picture uploaded to ntfy', () => {
  it('arrives with its lines and its letters, and so do the title and the picture', async () => {
    const request = await upload({
      ...messageOf([
        { title: '完了', rows: [{ title: 'Архив' }, { title: 'Café', value: '1 → 2' }] },
      ]),
      title: 'Готово',
    })
    expect(headerOf(request, 'x-message')).toBe('完了\n• Архив\n• Café · 1 → 2')
    expect(headerOf(request, 'x-title')).toBe('Готово')
    expect(request.body).toEqual(Buffer.from(BYTES))
  })

  it('is cut by the bytes of the message, not of the header that carries it', async () => {
    const rows = Array.from({ length: 4000 }, (_, i) => ({ title: `Архив ${i + 1}` }))
    const message = headerOf(await upload(messageOf([{ rows }])), 'x-message')
    const said = message.split('\n').filter((line) => line.startsWith('•')).length
    expect(message.endsWith(`\n…and ${4000 - said} more`)).toBe(true)
    expect(Buffer.byteLength(message)).toBeLessThanOrEqual(4096)
    expect(Buffer.byteLength(message)).toBeGreaterThan(4050)
  })

  it('its tags, the name of its file and its buttons arrive with their letters', async () => {
    const request = await upload(
      {
        ...messageOf([{ rows: [{ title: 'A' }] }]),
        actions: [{ id: 'open', label: 'Открыть', url: 'https://example.com/a' }],
      },
      { name: '快照.jpg', tags: ['warning', 'café'] },
    )
    for (const [header, value] of [
      ['x-tags', 'warning,café'],
      ['x-filename', '快照.jpg'],
      ['x-actions', 'view, Открыть, https://example.com/a'],
    ] as const) {
      expect(request.headers[header]).toMatch(/^=\?UTF-8\?B\?/)
      expect(headerOf(request, header)).toBe(value)
    }
  })

  it('leaves a plain text readable in the header, and encodes one that looks encoded', async () => {
    const own = messageOf([], 'own')
    const plain = await upload({ ...own, body: 'All done' })
    expect(plain.headers['x-message']).toBe('All done')
    received = []
    const encoded = await upload({ ...own, body: '=?UTF-8?B?QQ==?=' })
    expect(encoded.headers['x-message']).toMatch(/^=\?UTF-8\?B\?[^?]+\?=$/)
    expect(headerOf(encoded, 'x-message')).toBe('=?UTF-8?B?QQ==?=')
  })
})
