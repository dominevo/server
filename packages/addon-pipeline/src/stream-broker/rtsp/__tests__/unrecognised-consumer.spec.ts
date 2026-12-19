import { Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RtspSession } from '../rtsp-session.js'

const SDP = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=control:trackID=0\r\n'

const sockets: Socket[] = []
afterEach(() => {
  for (const socket of sockets.splice(0)) socket.destroy()
})

/** An unconnected socket whose writes go nowhere: the session only parses and answers. */
function socketOf(): Socket {
  const socket = new Socket()
  socket.write = (): boolean => true
  sockets.push(socket)
  return socket
}

function options(agent: string): Buffer {
  return Buffer.from(`OPTIONS rtsp://h/t RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: ${agent}\r\n\r\n`)
}

describe('a consumer declaration this broker does not know', () => {
  it('is reported once per session and attributed unknown', () => {
    const socket = socketOf()
    const seen = vi.fn()
    const session = new RtspSession(socket, SDP, undefined, false, undefined, seen)
    socket.emit('data', options('consumer/not-a-kind/x/y'))
    socket.emit('data', options('consumer/not-a-kind/x/y'))
    expect(seen).toHaveBeenCalledTimes(1)
    expect(seen).toHaveBeenCalledWith('consumer/not-a-kind/x/y')
    expect(session.getInfo().attribution.kind).toBe('unknown')
  })

  it('stays silent for a known declaration and for an ordinary agent', () => {
    for (const agent of ['consumer/homekit/export-hap/live', 'Lavf60']) {
      const socket = socketOf()
      const seen = vi.fn()
      new RtspSession(socket, SDP, undefined, false, undefined, seen)
      socket.emit('data', options(agent))
      expect(seen).not.toHaveBeenCalled()
    }
  })
})
