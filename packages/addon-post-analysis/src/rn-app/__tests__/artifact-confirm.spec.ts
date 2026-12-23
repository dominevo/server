import { describe, expect, it } from 'vitest'
import { confirmBounded, CONFIRM_CONCURRENCY } from '../artifact-confirm.js'
import type { ArtifactCheck } from '../activity-model.js'

const ABSENT: ArtifactCheck = { state: 'absent' }

describe('the per-id confirmation is bounded (planning#1289)', () => {
  it('asks every id once and never more than the limit at a time', async () => {
    const ids = Array.from({ length: 11 }, (_, i) => `a${i}`)
    let inFlight = 0
    let peak = 0
    const asked: string[] = []
    const answers: string[] = []
    await confirmBounded(
      ids,
      async (id) => {
        asked.push(id)
        inFlight++
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 1))
        inFlight--
        return ABSENT
      },
      (id) => answers.push(id),
    )
    expect(CONFIRM_CONCURRENCY).toBe(4)
    expect(peak).toBe(4)
    expect(asked.sort()).toEqual([...ids].sort())
    expect(answers).toHaveLength(11)
  })

  it('asks nothing for no ids', async () => {
    let calls = 0
    await confirmBounded(
      [],
      async () => {
        calls++
        return ABSENT
      },
      () => undefined,
    )
    expect(calls).toBe(0)
  })
})
