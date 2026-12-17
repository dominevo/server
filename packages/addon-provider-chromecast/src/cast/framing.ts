/**
 * Length-prefixed framing of the receiver protocol: every frame is a 4-byte
 * big-endian length followed by one protobuf message. Only the seven fields the
 * sender needs are encoded; the rest are skipped on decode.
 *
 * Message fields: 1 protocol version (varint), 2 source id, 3 destination id,
 * 4 namespace, 5 payload type (0 string, 1 binary), 6 string payload,
 * 7 binary payload.
 */

const FIELD_PROTOCOL_VERSION = 1
const FIELD_SOURCE = 2
const FIELD_DESTINATION = 3
const FIELD_NAMESPACE = 4
const FIELD_PAYLOAD_TYPE = 5
const FIELD_PAYLOAD_UTF8 = 6
const FIELD_PAYLOAD_BINARY = 7

const WIRE_VARINT = 0
const WIRE_FIXED64 = 1
const WIRE_LENGTH_DELIMITED = 2
const WIRE_FIXED32 = 5

/** A receiver protocol is small-message; a length past this is a corrupt stream. */
export const MAX_FRAME_BYTES = 1024 * 1024

export type CastPayloadType = 'string' | 'binary'

export interface CastFrame {
  readonly sourceId: string
  readonly destinationId: string
  readonly namespace: string
  readonly payloadType: CastPayloadType
  /** The string payload; empty for a binary frame (the bytes are not kept). */
  readonly payload: string
}

function varint(value: number): Buffer {
  const bytes: number[] = []
  let rest = value
  while (rest >= 0x80) {
    bytes.push((rest % 0x80) | 0x80)
    rest = Math.floor(rest / 0x80)
  }
  bytes.push(rest)
  return Buffer.from(bytes)
}

function tag(field: number, wire: number): Buffer {
  return varint(field * 8 + wire)
}

function stringField(field: number, value: string): Buffer {
  const body = Buffer.from(value, 'utf8')
  return Buffer.concat([tag(field, WIRE_LENGTH_DELIMITED), varint(body.length), body])
}

/** Encode one string-payload frame, length prefix included. */
export function encodeCastFrame(frame: Omit<CastFrame, 'payloadType'>): Buffer {
  const message = Buffer.concat([
    tag(FIELD_PROTOCOL_VERSION, WIRE_VARINT),
    varint(0),
    stringField(FIELD_SOURCE, frame.sourceId),
    stringField(FIELD_DESTINATION, frame.destinationId),
    stringField(FIELD_NAMESPACE, frame.namespace),
    tag(FIELD_PAYLOAD_TYPE, WIRE_VARINT),
    varint(0),
    stringField(FIELD_PAYLOAD_UTF8, frame.payload),
  ])
  const prefix = Buffer.alloc(4)
  prefix.writeUInt32BE(message.length, 0)
  return Buffer.concat([prefix, message])
}

interface VarintRead {
  readonly value: number
  readonly next: number
}

function readVarint(buf: Buffer, from: number): VarintRead {
  let value = 0
  let scale = 1
  let at = from
  for (;;) {
    const byte = buf[at]
    if (byte === undefined) throw new Error('truncated varint')
    at += 1
    value += (byte % 0x80) * scale
    if (byte < 0x80) return { value, next: at }
    scale *= 0x80
    if (scale > 2 ** 49) throw new Error('varint too long')
  }
}

function decodeMessage(buf: Buffer): CastFrame {
  let sourceId = ''
  let destinationId = ''
  let namespace = ''
  let payloadType: CastPayloadType = 'string'
  let payload = ''
  let at = 0
  while (at < buf.length) {
    const head = readVarint(buf, at)
    at = head.next
    const field = Math.floor(head.value / 8)
    const wire = head.value % 8
    if (wire === WIRE_VARINT) {
      const read = readVarint(buf, at)
      at = read.next
      if (field === FIELD_PAYLOAD_TYPE) payloadType = read.value === 1 ? 'binary' : 'string'
    } else if (wire === WIRE_LENGTH_DELIMITED) {
      const len = readVarint(buf, at)
      const end = len.next + len.value
      if (end > buf.length) throw new Error('truncated field')
      const text = () => buf.toString('utf8', len.next, end)
      if (field === FIELD_SOURCE) sourceId = text()
      else if (field === FIELD_DESTINATION) destinationId = text()
      else if (field === FIELD_NAMESPACE) namespace = text()
      else if (field === FIELD_PAYLOAD_UTF8) payload = text()
      else if (field === FIELD_PAYLOAD_BINARY) payloadType = 'binary'
      at = end
    } else if (wire === WIRE_FIXED64) {
      at += 8
    } else if (wire === WIRE_FIXED32) {
      at += 4
    } else {
      throw new Error(`unsupported wire type ${wire}`)
    }
  }
  return { sourceId, destinationId, namespace, payloadType, payload }
}

/** Reassembles frames from a byte stream that arrives in arbitrary chunks. */
export class CastFrameDecoder {
  private pending: Buffer = Buffer.alloc(0)

  /** Feed bytes; returns every frame completed by them. Throws on a corrupt stream. */
  push(chunk: Buffer): CastFrame[] {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    const frames: CastFrame[] = []
    for (;;) {
      if (this.pending.length < 4) break
      const length = this.pending.readUInt32BE(0)
      if (length > MAX_FRAME_BYTES) throw new Error(`frame of ${length} bytes exceeds the limit`)
      if (this.pending.length < 4 + length) break
      frames.push(decodeMessage(this.pending.subarray(4, 4 + length)))
      this.pending = this.pending.subarray(4 + length)
    }
    return frames
  }
}
