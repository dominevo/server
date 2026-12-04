/**
 * An incremental RTSP stream parser: text messages (requests and responses, with a
 * `Content-Length` body) and `$`-framed interleaved binary data, in the order they arrive.
 */

export interface RtspMessage {
  readonly kind: 'message'
  readonly startLine: string
  readonly headers: readonly (readonly [string, string])[]
  readonly body: Buffer
}

export interface RtspData {
  readonly kind: 'data'
  readonly channel: number
  readonly payload: Buffer
}

export type RtspUnit = RtspMessage | RtspData

const HEADER_END = Buffer.from('\r\n\r\n')
const MAX_HEADER = 64 * 1024
const MAX_BODY = 1024 * 1024

export class RtspParseError extends Error {}

export function headerOf(message: RtspMessage, name: string): string | undefined {
  const lower = name.toLowerCase()
  return message.headers.find(([key]) => key.toLowerCase() === lower)?.[1]
}

export function withHeader(
  headers: readonly (readonly [string, string])[],
  name: string,
  value: string | null,
): readonly (readonly [string, string])[] {
  const lower = name.toLowerCase()
  const rest = headers.filter(([key]) => key.toLowerCase() !== lower)
  return value === null ? rest : [...rest, [name, value] as const]
}

export function serialize(message: {
  readonly startLine: string
  readonly headers: readonly (readonly [string, string])[]
  readonly body: Buffer
}): Buffer {
  const headers = withHeader(
    message.headers,
    'Content-Length',
    message.body.length > 0 ? String(message.body.length) : null,
  )
  const head = [message.startLine, ...headers.map(([k, v]) => `${k}: ${v}`)].join('\r\n')
  return Buffer.concat([Buffer.from(`${head}\r\n\r\n`, 'latin1'), message.body])
}

export function frame(channel: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(4)
  header[0] = 0x24
  header[1] = channel
  header.writeUInt16BE(payload.length, 2)
  return Buffer.concat([header, payload])
}

export class RtspParser {
  private buffer: Buffer = Buffer.alloc(0)

  /** Feed bytes; returns every complete unit now available. Throws on a malformed stream. */
  push(chunk: Buffer): RtspUnit[] {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    const out: RtspUnit[] = []
    for (;;) {
      const unit = this.next()
      if (unit === null) return out
      out.push(unit)
    }
  }

  private next(): RtspUnit | null {
    const buf = this.buffer
    if (buf.length === 0) return null
    if (buf[0] === 0x24) {
      if (buf.length < 4) return null
      const length = buf.readUInt16BE(2)
      if (buf.length < 4 + length) return null
      const unit: RtspData = {
        kind: 'data',
        channel: buf[1] ?? 0,
        payload: buf.subarray(4, 4 + length),
      }
      this.buffer = buf.subarray(4 + length)
      return unit
    }
    const end = buf.indexOf(HEADER_END)
    if (end < 0) {
      if (buf.length > MAX_HEADER) throw new RtspParseError('RTSP header too large')
      return null
    }
    const lines = buf.subarray(0, end).toString('latin1').split('\r\n')
    const startLine = lines[0] ?? ''
    if (!/^(RTSP\/|[A-Z_]+ )/.test(startLine))
      throw new RtspParseError(`not an RTSP message: ${startLine.slice(0, 40)}`)
    const headers: (readonly [string, string])[] = []
    for (const line of lines.slice(1)) {
      const colon = line.indexOf(':')
      if (colon > 0)
        headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()] as const)
    }
    const lengthHeader = headers.find(([k]) => k.toLowerCase() === 'content-length')?.[1]
    const length = lengthHeader === undefined ? 0 : Number(lengthHeader)
    if (!Number.isInteger(length) || length < 0 || length > MAX_BODY)
      throw new RtspParseError('bad Content-Length')
    const bodyStart = end + HEADER_END.length
    if (buf.length < bodyStart + length) return null
    this.buffer = buf.subarray(bodyStart + length)
    return {
      kind: 'message',
      startLine,
      headers,
      body: buf.subarray(bodyStart, bodyStart + length),
    }
  }
}
