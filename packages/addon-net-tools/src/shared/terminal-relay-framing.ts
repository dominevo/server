/**
 * The frames a terminal's node stream carries between the node that holds the SSH shell and the
 * hub that serves the browser (planning#1168): `[type:1][len:4 big-endian][payload]`.
 *
 *   data    0x01  terminal bytes, both ways
 *   resize  0x02  hub → node, payload `cols:u16 rows:u16`
 *   exit    0x03  node → hub, payload `code:i32 (−1: none)` then `signal` utf8
 *   error   0x04  node → hub, payload utf8 reason; always the last frame
 *
 * Pure: no I/O. A stream gives bytes in any split, so {@link FrameDecoder} buffers a partial
 * frame and yields every whole one; a payload over {@link RELAY_MAX_PAYLOAD_BYTES} is refused
 * from its header alone, before a byte of it is buffered.
 */

export type RelayFrame =
  | { readonly type: 'data'; readonly payload: Buffer }
  | { readonly type: 'resize'; readonly cols: number; readonly rows: number }
  | { readonly type: 'exit'; readonly code: number | null; readonly signal: string | null }
  | { readonly type: 'error'; readonly reason: string }

export const RELAY_MAX_PAYLOAD_BYTES = 1024 * 1024
export const RELAY_HEADER_BYTES = 5

const TYPE_DATA = 0x01
const TYPE_RESIZE = 0x02
const TYPE_EXIT = 0x03
const TYPE_ERROR = 0x04

export class RelayFramingError extends Error {
  constructor(detail: string) {
    super(detail)
    this.name = 'RelayFramingError'
  }
}

function frame(type: number, payload: Buffer): Buffer {
  if (payload.length > RELAY_MAX_PAYLOAD_BYTES) {
    throw new RelayFramingError(`payload of ${payload.length} bytes exceeds the frame limit`)
  }
  const header = Buffer.alloc(RELAY_HEADER_BYTES)
  header.writeUInt8(type, 0)
  header.writeUInt32BE(payload.length, 1)
  return Buffer.concat([header, payload])
}

export function encodeFrame(f: RelayFrame): Buffer {
  switch (f.type) {
    case 'data':
      return frame(TYPE_DATA, f.payload)
    case 'resize': {
      const p = Buffer.alloc(4)
      p.writeUInt16BE(f.cols, 0)
      p.writeUInt16BE(f.rows, 2)
      return frame(TYPE_RESIZE, p)
    }
    case 'exit': {
      const signal = Buffer.from(f.signal ?? '', 'utf8')
      const p = Buffer.alloc(4 + signal.length)
      p.writeInt32BE(f.code ?? -1, 0)
      signal.copy(p, 4)
      return frame(TYPE_EXIT, p)
    }
    case 'error':
      return frame(TYPE_ERROR, Buffer.from(f.reason, 'utf8'))
  }
}

function decodeFrame(type: number, payload: Buffer): RelayFrame {
  switch (type) {
    case TYPE_DATA:
      return { type: 'data', payload }
    case TYPE_RESIZE: {
      if (payload.length !== 4) throw new RelayFramingError('a resize frame carries 4 bytes')
      const cols = payload.readUInt16BE(0)
      const rows = payload.readUInt16BE(2)
      if (cols < 1 || rows < 1) throw new RelayFramingError('a resize frame needs a size')
      return { type: 'resize', cols, rows }
    }
    case TYPE_EXIT: {
      if (payload.length < 4) throw new RelayFramingError('an exit frame carries a code')
      const code = payload.readInt32BE(0)
      const signal = payload.subarray(4).toString('utf8')
      return {
        type: 'exit',
        code: code === -1 ? null : code,
        signal: signal === '' ? null : signal,
      }
    }
    case TYPE_ERROR:
      return { type: 'error', reason: payload.toString('utf8') }
    default:
      throw new RelayFramingError(`unknown frame type ${type}`)
  }
}

/** Feed it bytes in any split; it returns the whole frames those bytes complete. */
export class FrameDecoder {
  private pending: Buffer = Buffer.alloc(0)

  push(chunk: Buffer): RelayFrame[] {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    const frames: RelayFrame[] = []
    for (;;) {
      if (this.pending.length < RELAY_HEADER_BYTES) break
      const type = this.pending.readUInt8(0)
      const length = this.pending.readUInt32BE(1)
      // From the header alone: an oversize frame is never buffered.
      if (length > RELAY_MAX_PAYLOAD_BYTES) {
        throw new RelayFramingError(`a frame announces ${length} bytes, over the frame limit`)
      }
      if (this.pending.length < RELAY_HEADER_BYTES + length) break
      const payload = this.pending.subarray(RELAY_HEADER_BYTES, RELAY_HEADER_BYTES + length)
      this.pending = this.pending.subarray(RELAY_HEADER_BYTES + length)
      frames.push(decodeFrame(type, Buffer.from(payload)))
    }
    return frames
  }

  /** Bytes of a frame that has not completed. */
  get buffered(): number {
    return this.pending.length
  }
}

/** A stream of terminal bytes is cut into data frames no larger than this, so one write never trips the limit. */
export function dataFrames(chunk: Buffer): Buffer[] {
  const out: Buffer[] = []
  for (let at = 0; at < chunk.length; at += RELAY_MAX_PAYLOAD_BYTES) {
    out.push(
      encodeFrame({ type: 'data', payload: chunk.subarray(at, at + RELAY_MAX_PAYLOAD_BYTES) }),
    )
  }
  return out
}
