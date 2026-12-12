/**
 * Control frames of a node stream (planning#1168). Binary WebSocket frames are
 * payload; TEXT frames are kernel control, JSON, validated here. Only the hub
 * sends them: `spliced` once both ends are connected, `end` just before it
 * closes a session. An endpoint sends one control frame only: `half-close`,
 * after its writable side ended; the hub forwards it behind the bytes it
 * already carried, so the peer's readable ends AFTER every byte written before
 * `end()`. Any other text frame from an endpoint is a violation.
 */
import type { NodeStreamEndReason } from '@dominevo/types'
import { z } from 'zod'

export type NodeStreamControlFrame =
  | { readonly type: 'spliced' }
  | { readonly type: 'half-close' }
  | { readonly type: 'end'; readonly reason: NodeStreamEndReason }

const END_REASONS: readonly [NodeStreamEndReason, ...NodeStreamEndReason[]] = [
  'closed-local',
  'closed-remote',
  'idle-timeout',
  'stalled',
  'peer-lost',
  'peer-never-dialled',
  'frame-too-large',
  'node-offline',
  'shutdown',
  'error',
]

const NodeStreamControlFrameSchema: z.ZodType<NodeStreamControlFrame> = z.discriminatedUnion(
  'type',
  [
    z.object({ type: z.literal('spliced') }),
    z.object({ type: z.literal('half-close') }),
    z.object({ type: z.literal('end'), reason: z.enum(END_REASONS) }),
  ],
)

export function encodeControlFrame(frame: NodeStreamControlFrame): string {
  return JSON.stringify(frame)
}

export type DecodedControlFrame =
  | { readonly kind: 'frame'; readonly frame: NodeStreamControlFrame }
  | { readonly kind: 'invalid'; readonly detail: string }

/** A control frame is a few dozen bytes; anything larger is refused before it is parsed. */
export const NODE_STREAM_CONTROL_FRAME_MAX_BYTES = 1024

export function decodeControlFrame(text: string): DecodedControlFrame {
  if (Buffer.byteLength(text, 'utf8') > NODE_STREAM_CONTROL_FRAME_MAX_BYTES) {
    return { kind: 'invalid', detail: 'control frame too large' }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { kind: 'invalid', detail: 'not JSON' }
  }
  const parsed = NodeStreamControlFrameSchema.safeParse(raw)
  if (!parsed.success) return { kind: 'invalid', detail: parsed.error.message }
  return { kind: 'frame', frame: parsed.data }
}

/** WebSocket close code per end reason (1000 normal, 1008 policy, 1009 size, 1011 server). */
export function closeCodeFor(reason: NodeStreamEndReason): number {
  switch (reason) {
    case 'frame-too-large':
      return 1009
    case 'stalled':
    case 'peer-never-dialled':
      return 1008
    case 'peer-lost':
    case 'node-offline':
    case 'error':
      return 1011
    case 'closed-local':
    case 'closed-remote':
    case 'idle-timeout':
    case 'shutdown':
      return 1000
  }
}
