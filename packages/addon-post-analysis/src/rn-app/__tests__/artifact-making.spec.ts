import { describe, expect, it } from 'vitest'
import type { ArtifactAnswer } from '../artifact-files.js'
import {
  ASK_AGAIN_MS,
  LONGEST_WAIT_MS,
  SHORTEST_PAUSE_MS,
  stepOf,
  type MakingWait,
} from '../artifact-making.js'

const NOW = 1_000_000_000_000
const making = (left: number): ArtifactAnswer => ({ state: 'making', giveUpAtMs: NOW + left })
const at = (uptime: number, now = NOW + uptime): { uptime: number; now: number } => ({
  uptime,
  now,
})
const waiting = (over: Partial<MakingWait> = {}): MakingWait => ({
  startedAt: 0,
  deadline: 30_000,
  nextAt: 0,
  ...over,
})

describe('the wait for a file still being made', () => {
  it('asks again after a pause, and once more at the hub’s own moment', () => {
    expect(stepOf(undefined, making(30_000), at(0))).toEqual({
      check: { state: 'making' },
      wait: { startedAt: 0, deadline: 30_000, nextAt: ASK_AGAIN_MS },
    })
    expect(stepOf(waiting(), making(30_000), at(28_500)).wait?.nextAt).toBe(30_000)
  })

  it('is never faster than once a second', () => {
    expect(ASK_AGAIN_MS).toBeGreaterThanOrEqual(1_000)
    expect(SHORTEST_PAUSE_MS).toBeGreaterThanOrEqual(1_000)
    expect(stepOf(waiting(), making(30_000), at(29_990)).wait?.nextAt).toBe(30_990)
  })

  it('a device with a wrong clock neither stops early nor waits for ever', () => {
    for (const now of [NOW + 86_400_000, NOW - 86_400_000]) {
      const first = stepOf(undefined, making(30_000), at(0, now))
      expect(first.wait?.deadline).toBe(LONGEST_WAIT_MS)
      const last = stepOf(first.wait, making(30_000), at(LONGEST_WAIT_MS, now))
      expect(last).toEqual({ check: { state: 'failed' } })
    }
  })

  it('a hub that is away for a moment does not end it; past the promise it can be asked again', () => {
    const away = stepOf(waiting(), { state: 'failed' }, at(10_000))
    expect(away.check).toEqual({ state: 'making' })
    expect(away.wait?.deadline).toBe(30_000)
    expect(stepOf(waiting(), { state: 'failed' }, at(30_000))).toEqual({
      check: { state: 'failed' },
    })
  })

  it('without a wait every answer means what it always meant', () => {
    expect(stepOf(undefined, { state: 'failed' }, at(0))).toEqual({ check: { state: 'failed' } })
    expect(stepOf(undefined, { state: 'absent' }, at(0))).toEqual({ check: { state: 'absent' } })
    expect(stepOf(waiting(), { state: 'absent' }, at(4_000))).toEqual({
      check: { state: 'absent' },
    })
  })
})
