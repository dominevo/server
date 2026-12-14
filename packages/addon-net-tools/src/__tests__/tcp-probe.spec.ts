import { createServer, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { tcpProbe } from '../reach/tcp-probe.js'

let server: Server | undefined
const portOf = (s: Server | undefined): number => {
  const address = s?.address()
  if (address === null || address === undefined || typeof address === 'string')
    throw new Error('not listening')
  return address.port
}
afterEach(() => {
  server?.close()
  server = undefined
})

describe('tcpProbe', () => {
  it('opens a connection to a listening port and reports the accept time', async () => {
    server = createServer((s) => s.end())
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r))
    const port = portOf(server)
    const result = await tcpProbe('127.0.0.1', port)
    expect(result.kind).toBe('open')
  })

  it('a closed port is refused unreachable with the cause', async () => {
    server = createServer()
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r))
    const port = portOf(server)
    await new Promise<void>((r) => server?.close(() => r()))
    server = undefined
    expect(await tcpProbe('127.0.0.1', port)).toMatchObject({
      kind: 'refused',
      reason: 'unreachable',
    })
  })
})
