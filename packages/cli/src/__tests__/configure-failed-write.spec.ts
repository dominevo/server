import { createServer, type RequestListener, type Server } from 'node:http'
import { createHubClient, HubHttpError, HubRpcError } from '@dominevo/develop'
import { afterEach, describe, expect, it } from 'vitest'
import { failedWrite } from '../mcp/configure-common.js'

const STEP = { what: 'recording', applied: [], notAttempted: [] }
const messageFor = (err: unknown): string => failedWrite('demo_tool', STEP, err).message

let server: Server | undefined

/** What the real client throws when the server answers a write like this. */
async function thrownBy(answer: RequestListener): Promise<unknown> {
  const local = createServer(answer)
  server = local
  await new Promise<void>((done) => local.listen(0, '127.0.0.1', done))
  const address = local.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const client = createHubClient({ baseUrl: `http://127.0.0.1:${address.port}`, token: 't' })
  return client.call('POST', 'a.b', {}).then(
    () => new Error('answered'),
    (err: unknown) => err,
  )
}

describe('a write that did not go through', () => {
  afterEach(() => {
    server?.closeAllConnections()
    server?.close()
  })

  it.each<[string, RequestListener]>([
    [
      'the connection drops in the middle of the body',
      (_req, res) => {
        res.writeHead(200, { 'content-length': '500' })
        res.write('{"result":', () => res.socket?.destroy())
      },
    ],
    [
      'the body ends before the envelope does',
      (_req, res) => {
        res.writeHead(200)
        res.end('{"result":')
      },
    ],
    [
      'a gateway answers 502 with a page',
      (_req, res) => {
        res.writeHead(502)
        res.end('<html>Bad gateway</html>')
      },
    ],
    [
      'a gateway answers 502 with its own error object',
      (_req, res) => {
        res.writeHead(502)
        res.end(JSON.stringify({ error: { message: 'Bad Gateway' } }))
      },
    ],
    [
      'the hub answers that the call timed out',
      (_req, res) => {
        res.writeHead(408)
        res.end(
          JSON.stringify({
            error: { json: { message: 'gave up', code: -32008, data: { code: 'TIMEOUT' } } },
          }),
        )
      },
    ],
  ])('is not confirmed when %s', async (_name, answer) => {
    expect(messageFor(await thrownBy(answer))).toContain('not confirmed, read it again')
  })

  it.each([
    ['a refusal by the hub', new HubRpcError('no', undefined, 'a.b', 400)],
    ['a request the server does not take', new HubHttpError('no', 404, 'a.b')],
    ['a connection that was never made', new Error('connect ECONNREFUSED 127.0.0.1:1')],
  ])('is reported as not switched after %s', (_name, err) => {
    expect(messageFor(err)).toContain('recording was not switched')
  })

  it('never repeats a credential from the message', () => {
    const said = messageFor(new Error('POST https://bob:s3cretpw@example.com/x failed'))
    expect(said).toContain('example.com')
    expect(said).not.toContain('s3cretpw')
  })
})
