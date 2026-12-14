import { describe, expect, it } from 'vitest'
import { TailRing } from '../hub/terminal-ring.js'

const text = (frames: readonly Buffer[]): string => Buffer.concat(frames).toString()

describe('TailRing', () => {
  it('holds exactly its capacity without flagging truncation', () => {
    const ring = new TailRing(8)
    ring.push(Buffer.from('1234'))
    ring.push(Buffer.from('5678'))
    const tail = ring.take()
    expect(text(tail.frames)).toBe('12345678')
    expect(tail.bytes).toBe(8)
    expect(tail.truncated).toBe(false)
  })

  it('keeps the newest bytes of a single chunk larger than the capacity', () => {
    const ring = new TailRing(4)
    ring.push(Buffer.from('abcdefghij'))
    const tail = ring.take()
    expect(text(tail.frames)).toBe('ghij')
    expect(tail.truncated).toBe(true)
  })

  it('starts empty and untruncated after a take', () => {
    const ring = new TailRing(4)
    ring.push(Buffer.from('abcdefgh'))
    ring.take()
    const tail = ring.take()
    expect(tail.bytes).toBe(0)
    expect(tail.truncated).toBe(false)
  })
})
