/**
 * The wire of an LL-HLS relay session (D1172, planning#1359 P4): the node that remuxes a camera
 * sends the remux's fMP4 units to the hub as `[u8 kind][u32 BE length][bytes]` records over a node
 * stream. The units are the muxer's own (an `init` once, then one `fragment` per part): nothing is
 * re-encoded, re-timed or numbered on the way — the hub's ring numbers segments and parts exactly as
 * it does for a local remux, so a viewer cannot tell the two apart.
 */
import type { Fmp4Unit, Fmp4UnitKind } from '@dominevo/types'

/** A record longer than this is a corrupt stream, never a part (the open-segment cap is 12 MiB). */
export const HLS_RELAY_MAX_UNIT_BYTES = 8 * 1024 * 1024

const KIND_INIT = 0
const KIND_FRAGMENT = 1
const HEADER_BYTES = 5

export function encodeHlsRelayUnit(kind: Fmp4UnitKind, data: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(HEADER_BYTES + data.length)
  out.writeUInt8(kind === 'init' ? KIND_INIT : KIND_FRAGMENT, 0)
  out.writeUInt32BE(data.length, 1)
  out.set(data, HEADER_BYTES)
  return out
}

/**
 * Reassembles records from arbitrary chunking and numbers the units as the splitter does (`0` for
 * the init, then `1, 2, …`). A bad record throws: the caller ends the session on it.
 */
export class HlsRelayUnitDecoder {
  private pending: Buffer = Buffer.alloc(0)
  private sequence = 0

  push(chunk: Buffer): readonly Fmp4Unit[] {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    const units: Fmp4Unit[] = []
    while (this.pending.length >= HEADER_BYTES) {
      const kindByte = this.pending.readUInt8(0)
      const length = this.pending.readUInt32BE(1)
      if (kindByte !== KIND_INIT && kindByte !== KIND_FRAGMENT) {
        throw new Error(`hls relay: unknown record kind ${String(kindByte)}`)
      }
      if (length === 0 || length > HLS_RELAY_MAX_UNIT_BYTES) {
        throw new Error(`hls relay: record of ${String(length)} bytes`)
      }
      if (this.pending.length < HEADER_BYTES + length) break
      const kind: Fmp4UnitKind = kindByte === KIND_INIT ? 'init' : 'fragment'
      const data = Uint8Array.prototype.slice.call(
        this.pending.subarray(HEADER_BYTES, HEADER_BYTES + length),
      )
      units.push({ kind, data, sequence: kind === 'init' ? 0 : this.nextFragmentSequence() })
      this.pending = this.pending.subarray(HEADER_BYTES + length)
    }
    return units
  }

  private nextFragmentSequence(): number {
    this.sequence += 1
    return this.sequence
  }
}
