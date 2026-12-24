import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import type { AddonPeerBytes, PeerBytesHandler } from '@dominevo/types'

/**
 * A same-host peer-bytes stand-in over REAL loopback HTTP: `offer` keeps the
 * handler behind a one-shot URL, `open` fetches it. Counts what was opened so a
 * spec can assert a source was never pulled.
 */
export interface LoopbackPeerBytes {
  readonly peerBytes: AddonPeerBytes
  opened(): number
  offered(): number
  close(): Promise<void>
}

export async function loopbackPeerBytes(hostNodeId = 'hub'): Promise<LoopbackPeerBytes> {
  const handlers = new Map<string, PeerBytesHandler>()
  let opened = 0
  let offered = 0
  let next = 0
  const server: Server = createServer((req, res) => {
    const handler = handlers.get(req.url ?? '')
    if (handler === undefined) {
      res.writeHead(404).end()
      return
    }
    handlers.delete(req.url ?? '')
    void handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address: AddressInfo | string | null = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const base = `http://127.0.0.1:${address.port}`
  const unused = async () =>
    ({ kind: 'refused', code: 'listener-failed', detail: 'unused' }) as const
  const peerBytes: AddonPeerBytes = {
    hostNodeId,
    outstanding: 0,
    offer: async (options) => {
      offered += 1
      const path = `/t${next++}`
      handlers.set(path, options.handler)
      return {
        kind: 'ticket',
        ticket: {
          url: `${base}${path}`,
          hostNodeId,
          expiresAtMs: Date.now() + 30_000,
          declaredBytes: options.declaredBytes ?? null,
        },
      }
    },
    offerBuffer: unused,
    offerFile: unused,
    open: async (ticket) => {
      opened += 1
      const response = await fetch(ticket.url)
      if (!response.ok || response.body === null)
        return {
          kind: 'refused',
          code: 'producer-refused',
          detail: `status ${response.status}`,
          status: response.status,
        }
      // Pumped by hand: `Readable.fromWeb` wants Node's stream type, and the
      // page's DOM lib types `response.body` as the browser's.
      const reader = response.body.getReader()
      const stream = new Readable({
        read() {
          reader
            .read()
            .then(({ done, value }) => stream.push(done ? null : Buffer.from(value)))
            .catch((error: unknown) =>
              stream.destroy(error instanceof Error ? error : new Error(String(error))),
            )
        },
      })
      // The kernel hands the body over PAUSED: a `data` listener alone never starts it.
      stream.pause()
      return {
        kind: 'body',
        body: {
          status: response.status,
          contentType: response.headers.get('content-type'),
          declaredBytes: ticket.declaredBytes,
          stream,
          writeToFile: async () => {
            throw new Error('unused in specs')
          },
          cancel: () => {
            stream.destroy()
          },
        },
      }
    },
  }
  return {
    peerBytes,
    opened: () => opened,
    offered: () => offered,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
