import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { RAW_BODY_CONTENT_TYPES, registerRawBodyParsers } from '../raw-body-parsers.js'

async function buildApp() {
  const app = Fastify()
  registerRawBodyParsers(app)
  app.put('/echo', async (request) => {
    const chunks: Buffer[] = []
    for await (const chunk of request.raw) chunks.push(Buffer.from(chunk))
    return { bytes: Buffer.concat(chunks).toString('hex') }
  })
  await app.ready()
  return app
}

describe('registerRawBodyParsers', () => {
  const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])

  it('lists the octet-stream and png raw types only', () => {
    expect([...RAW_BODY_CONTENT_TYPES]).toEqual(['application/octet-stream', 'image/png'])
  })

  it.each(['image/png', 'application/octet-stream'])(
    'a PUT with %s reaches the handler with its bytes intact',
    async (contentType) => {
      const app = await buildApp()
      const res = await app.inject({
        method: 'PUT',
        url: '/echo',
        headers: { 'content-type': contentType },
        payload,
      })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ bytes: payload.toString('hex') })
      await app.close()
    },
  )

  it('an unregistered type is still refused with 415', async () => {
    const app = await buildApp()
    const res = await app.inject({
      method: 'PUT',
      url: '/echo',
      headers: { 'content-type': 'image/gif' },
      payload,
    })
    expect(res.statusCode).toBe(415)
    await app.close()
  })
})
