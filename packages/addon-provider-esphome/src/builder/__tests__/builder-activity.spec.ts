import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BuilderActivity } from '../builder-activity.js'

describe('BuilderActivity idle stop', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const IDLE = 60_000

  it('fires after the idle period when nothing is open', () => {
    const onIdle = vi.fn()
    const activity = new BuilderActivity({ idleMs: IDLE, onIdle })
    activity.arm()
    vi.advanceTimersByTime(IDLE - 1)
    expect(onIdle).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('never fires while a socket is open, however long it stays open', () => {
    const onIdle = vi.fn()
    const activity = new BuilderActivity({ idleMs: IDLE, onIdle })
    const release = activity.begin('socket')
    vi.advanceTimersByTime(IDLE * 10)
    expect(onIdle).not.toHaveBeenCalled()
    expect(activity.openCount()).toBe(1)
    release()
    vi.advanceTimersByTime(IDLE)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('never fires while a request is in flight (an upload or a long compile response)', () => {
    const onIdle = vi.fn()
    const activity = new BuilderActivity({ idleMs: IDLE, onIdle })
    const release = activity.begin('request')
    vi.advanceTimersByTime(IDLE * 3)
    expect(onIdle).not.toHaveBeenCalled()
    release()
  })

  it('counts every open one: the last release starts the clock, not the first', () => {
    const onIdle = vi.fn()
    const activity = new BuilderActivity({ idleMs: IDLE, onIdle })
    const a = activity.begin('socket')
    const b = activity.begin('socket')
    a()
    vi.advanceTimersByTime(IDLE * 2)
    expect(onIdle).not.toHaveBeenCalled()
    b()
    vi.advanceTimersByTime(IDLE)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('a release is idempotent', () => {
    const onIdle = vi.fn()
    const activity = new BuilderActivity({ idleMs: IDLE, onIdle })
    const a = activity.begin('socket')
    const b = activity.begin('socket')
    a()
    a()
    expect(activity.openCount()).toBe(1)
    b()
    expect(activity.openCount()).toBe(0)
  })

  it('a new request restarts the clock', () => {
    const onIdle = vi.fn()
    const activity = new BuilderActivity({ idleMs: IDLE, onIdle })
    activity.arm()
    vi.advanceTimersByTime(IDLE - 10)
    activity.begin('request')()
    vi.advanceTimersByTime(IDLE - 10)
    expect(onIdle).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10)
    expect(onIdle).toHaveBeenCalledTimes(1)
  })

  it('stop() cancels a pending idle', () => {
    const onIdle = vi.fn()
    const activity = new BuilderActivity({ idleMs: IDLE, onIdle })
    activity.arm()
    activity.stop()
    vi.advanceTimersByTime(IDLE * 2)
    expect(onIdle).not.toHaveBeenCalled()
  })
})
