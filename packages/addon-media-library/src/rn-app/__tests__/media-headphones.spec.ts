import { describe, expect, it } from 'vitest'
import { createHeadphonesMemory, HEADPHONES_RESUME_WINDOW_MS } from '../media-headphones.js'

const clock = () => {
  let at = 1_000
  return { now: () => at, pass: (ms: number) => void (at += ms) }
}

describe('headphones that come back', () => {
  it('start the video once, when the disconnection paused it a moment ago', () => {
    const { now, pass } = clock()
    const memory = createHeadphonesMemory(now)
    memory.pausedByDisconnect()
    pass(HEADPHONES_RESUME_WINDOW_MS - 1)
    expect(memory.takeResume()).toBe(true)
    expect(memory.takeResume()).toBe(false)
  })

  it('not after ten minutes', () => {
    const { now, pass } = clock()
    const memory = createHeadphonesMemory(now)
    memory.pausedByDisconnect()
    pass(HEADPHONES_RESUME_WINDOW_MS)
    expect(memory.takeResume()).toBe(false)
  })

  it('not when nothing was paused by a disconnection, or the person did something since', () => {
    const memory = createHeadphonesMemory(clock().now)
    expect(memory.takeResume()).toBe(false)
    memory.pausedByDisconnect()
    memory.forget()
    expect(memory.takeResume()).toBe(false)
  })
})
