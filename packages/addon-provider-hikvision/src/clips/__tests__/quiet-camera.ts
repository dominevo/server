/** A camera that speaks RTSP on a real socket, up to where a spec wants it to be slow. */
import { readFileSync } from 'node:fs'
import { type AddressInfo, createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { expect, vi } from 'vitest'

const sdp = readFileSync(join(import.meta.dirname, 'fixtures', 'replay-3833.sdp'), 'utf8')

export type Verb = 'DESCRIBE' | 'SETUP' | 'PLAY'

/** Answers as the camera does, except for the verb it is told to keep waiting. */
export class QuietCamera {
  readonly verbs: string[] = []
  readonly heads: string[] = []
  readonly sockets = new Set<Socket>()
  /** Lets the answer that is held go. */
  release = (): void => {}
  private server: Server | null = null

  constructor(
    private readonly holds: Verb | null,
    /** It leaves its side of the socket open when the other one has closed. */
    private readonly isSlowToClose = false,
  ) {}

  async listen(): Promise<number> {
    const server = createServer({ allowHalfOpen: this.isSlowToClose }, (socket) =>
      this.serve(socket),
    )
    this.server = server
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address: AddressInfo | string | null = server.address()
    return address === null || typeof address === 'string' ? 0 : address.port
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    await new Promise<void>((done) =>
      this.server === null ? done() : this.server.close(() => done()),
    )
  }

  async sees(verb: string): Promise<void> {
    await vi.waitFor(() => expect(this.verbs).toContain(verb))
  }

  private serve(socket: Socket): void {
    this.sockets.add(socket)
    socket.on('close', () => this.sockets.delete(socket))
    socket.on('error', () => {})
    let buffer = ''
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('latin1')
      for (let end = buffer.indexOf('\r\n\r\n'); end !== -1; end = buffer.indexOf('\r\n\r\n')) {
        const head = buffer.slice(0, end)
        buffer = buffer.slice(end + 4)
        const verb = head.split(' ')[0] ?? ''
        this.verbs.push(verb)
        this.heads.push(head)
        const answer = (): void => {
          socket.write(this.answerTo(verb, /CSeq: (\d+)/.exec(head)?.[1] ?? '1'))
        }
        if (verb === this.holds) this.release = answer
        else answer()
      }
    })
  }

  private answerTo(verb: string, cseq: string): string {
    const ok = `RTSP/1.0 200 OK\r\nCSeq: ${cseq}\r\n`
    if (verb === 'DESCRIBE') return `${ok}Content-Length: ${String(sdp.length)}\r\n\r\n${sdp}`
    return `${ok}Session: 77;timeout=60\r\n\r\n`
  }
}
