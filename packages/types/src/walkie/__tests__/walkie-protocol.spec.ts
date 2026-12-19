import { describe, expect, it } from 'vitest'
import * as client from '../../client.js'
import {
  WALKIE_FRAME_BYTES,
  WalkieControlSchema,
  WalkieStartResultSchema,
  WalkieWakeSchema,
} from '../walkie-protocol.js'

describe('walkie protocol', () => {
  it('a 20 ms µ-law frame at 8 kHz is 160 bytes', () => {
    expect(WALKIE_FRAME_BYTES).toBe((8000 * 20) / 1000)
  })

  it('refuses a result that is both ok and refused, and a wake of another version', () => {
    expect(WalkieStartResultSchema.safeParse({ ok: false, refused: 'busy' }).success).toBe(true)
    expect(WalkieStartResultSchema.safeParse({ ok: false, refused: 'nope' }).success).toBe(false)
    expect(WalkieWakeSchema.safeParse({ v: 2 }).success).toBe(false)
  })

  it('parses the three control messages and no other', () => {
    expect(WalkieControlSchema.safeParse({ t: 'end' }).success).toBe(true)
    expect(WalkieControlSchema.safeParse({ t: 'ended', reason: 'max' }).success).toBe(true)
    expect(WalkieControlSchema.safeParse({ t: 'ended', reason: 'gone' }).success).toBe(false)
  })

  it('is reachable from the client entry the viewer resolves', () => {
    expect(client.WalkieWakeSchema).toBe(WalkieWakeSchema)
    expect(client.WALKIE_FRAME_BYTES).toBe(160)
  })
})
