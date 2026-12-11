import { mkdtempSync, existsSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script, no declaration file
import { ABANDONED_AFTER_MS, createShipQueue } from '../lib/ship-queue.mjs'

describe('ship queue lock', () => {
  let dir: string
  let clock: number
  const alive = new Set<number>([100, 200, 300])
  const make = (pid: number, branch: string, host = 'mac', log: string[] = []) =>
    createShipQueue({
      dir,
      branch,
      pid,
      host,
      now: () => clock,
      isAlive: (p: number) => alive.has(p),
      log: (l: string) => log.push(l),
    })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ship-queue-'))
    clock = 1_000_000
    alive.clear()
    for (const p of [100, 200, 300]) alive.add(p)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('is exclusive: the second shipper waits, then gets the lock after release', () => {
    const a = make(100, 'a')
    const b = make(200, 'b')
    expect(a.tryAcquire().acquired).toBe(true)
    const rb = b.tryAcquire()
    expect(rb.acquired).toBe(false)
    expect(rb.holder.branch).toBe('a')
    a.release()
    expect(existsSync(join(dir, 'lock'))).toBe(false)
    expect(b.tryAcquire().acquired).toBe(true)
  })

  it('serves waiters FIFO by enqueue time', () => {
    const a = make(100, 'a')
    a.tryAcquire()
    const b = make(200, 'b')
    b.tryAcquire() // enqueued first
    clock += 5
    const c = make(300, 'c')
    c.tryAcquire()
    a.release()
    // c polls first but b is ahead of it in the queue
    expect(c.tryAcquire().acquired).toBe(false)
    expect(b.tryAcquire().acquired).toBe(true)
  })

  it('takes over from a dead holder on the same host and logs it', () => {
    const log: string[] = []
    const a = make(100, 'a')
    a.tryAcquire()
    alive.delete(100)
    const b = make(200, 'b', 'mac', log)
    expect(b.tryAcquire().acquired).toBe(true)
    expect(log.join('\n')).toMatch(/taking over.*pid 100.*dead/)
  })

  it('does not call a holder on another host dead from its pid', () => {
    const a = make(999, 'a', 'other-host')
    a.tryAcquire()
    const b = make(200, 'b')
    expect(b.tryAcquire().acquired).toBe(false)
  })

  it('treats a lock of another machine older than the hard timeout as abandoned and logs it', () => {
    const log: string[] = []
    const a = make(999, 'a', 'other-machine')
    a.tryAcquire()
    clock += ABANDONED_AFTER_MS + 1
    const b = make(200, 'b', 'mac', log)
    expect(b.tryAcquire().acquired).toBe(true)
    expect(log.join('\n')).toMatch(/abandoned/)
  })

  it('never takes the lock from a live local holder, however long its CI runs', () => {
    const a = make(100, 'a')
    a.tryAcquire()
    clock += ABANDONED_AFTER_MS * 3
    expect(make(200, 'b').tryAcquire().acquired).toBe(false)
  })

  it('drops the ticket of a dead waiter so it never blocks the queue', () => {
    const a = make(100, 'a')
    a.tryAcquire()
    const b = make(200, 'b')
    b.tryAcquire()
    alive.delete(200)
    a.release()
    const c = make(300, 'c')
    expect(c.tryAcquire().acquired).toBe(true)
    expect(readdirSync(join(dir, 'tickets'))).toHaveLength(1)
  })

  it('release is idempotent and never frees a lock another shipper took', () => {
    const a = make(100, 'a')
    a.tryAcquire()
    alive.delete(100)
    const b = make(200, 'b')
    expect(b.tryAcquire().acquired).toBe(true)
    a.release() // the stale holder exiting late
    expect(existsSync(join(dir, 'lock', 'holder.json'))).toBe(true)
    a.release()
  })

  it('takes over a lock dir that never got a holder file', () => {
    mkdirSync(join(dir, 'lock'), { recursive: true })
    writeFileSync(join(dir, 'lock', 'x'), '')
    const b = make(200, 'b')
    expect(b.tryAcquire().acquired).toBe(false)
    clock += 60_000
    // mtime is real wall time, so age the clock far past it
    clock = Date.now() + 120_000
    expect(b.tryAcquire().acquired).toBe(true)
  })

  it('acquire() waits through the poll until the holder releases', async () => {
    const a = make(100, 'a')
    a.tryAcquire()
    const log: string[] = []
    const b = make(200, 'b', 'mac', log)
    let polls = 0
    await b.acquire({
      sleep: async () => {
        polls += 1
        if (polls === 2) a.release()
      },
      pollMs: 1,
    })
    expect(b.isHolding()).toBe(true)
    expect(polls).toBe(2)
    expect(log[0]).toMatch(/held by a \(pid 100, mac\)/)
  })
})
