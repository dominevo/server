/**
 * One time-lapse export at a time (planning#1742): the turn line itself.
 */
import { describe, expect, it } from 'vitest'
import { createExportTurns, type ExportTurnStart } from '../export-turn.js'

interface Gate {
  readonly promise: Promise<void>
  readonly open: () => void
}

function gate(): Gate {
  let open: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

/** Every promise reaction that is already due. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('createExportTurns', () => {
  it('runs one turn at a time, in the order they were asked', async () => {
    const turns = createExportTurns({ now: () => 0 })
    const gates = [gate(), gate(), gate()]
    const started: number[] = []
    let running = 0
    let mostAtOnce = 0
    const all = gates.map((g, index) =>
      turns.run(async () => {
        started.push(index)
        running += 1
        mostAtOnce = Math.max(mostAtOnce, running)
        await g.promise
        running -= 1
        return index
      }),
    )
    await settle()
    expect(started).toEqual([0])
    expect(turns.waiting()).toBe(2)
    gates[0]?.open()
    await settle()
    expect(started).toEqual([0, 1])
    gates[1]?.open()
    gates[2]?.open()
    expect(await Promise.all(all)).toEqual([0, 1, 2])
    expect(mostAtOnce).toBe(1)
    expect(turns.waiting()).toBe(0)
  })

  it('a turn that fails frees the next one, and its error reaches its own caller', async () => {
    const turns = createExportTurns({ now: () => 0 })
    const failed = turns.run(async () => {
      throw new Error('the export failed')
    })
    const next = turns.run(async () => 'rendered')
    await expect(failed).rejects.toThrow('the export failed')
    await expect(next).resolves.toBe('rendered')
  })

  it('tells a turn how long it waited and how many were ahead', async () => {
    let now = 1_000
    const turns = createExportTurns({ now: () => now })
    const first = gate()
    const starts: ExportTurnStart[] = []
    const a = turns.run(async (start) => {
      starts.push(start)
      await first.promise
    })
    const b = turns.run(async (start) => {
      starts.push(start)
    })
    await settle()
    now += 90_000
    first.open()
    await Promise.all([a, b])
    expect(starts).toEqual([
      { waitedMs: 0, ahead: 0 },
      { waitedMs: 90_000, ahead: 1 },
    ])
  })

  it('a turn asked first goes before the waiting ones, never before the one running', async () => {
    const turns = createExportTurns({ now: () => 0 })
    const first = gate()
    const started: string[] = []
    const turn = (name: string, ahead?: (n: number) => void) =>
      turns.run(
        async () => {
          started.push(name)
          if (name === 'running') await first.promise
        },
        name.startsWith('person') ? { first: true, ...(ahead ? { onWait: ahead } : {}) } : {},
      )
    const waits: number[] = []
    const all = [turn('running'), turn('scheduled-1'), turn('scheduled-2')]
    await settle()
    all.push(
      turn('person-1', (n) => waits.push(n)),
      turn('person-2', (n) => waits.push(n)),
    )
    await settle()
    expect(started).toEqual(['running'])
    first.open()
    await Promise.all(all)
    expect(started).toEqual(['running', 'person-1', 'person-2', 'scheduled-1', 'scheduled-2'])
    // What each was told when it started to wait: the one running, then the person before it.
    expect(waits).toEqual([1, 2])
  })

  it('has no fixed length: every turn asked is kept once and run in order', async () => {
    const turns = createExportTurns({ now: () => 0 })
    const first = gate()
    const started: number[] = []
    const all = Array.from({ length: 40 }, (_, index) =>
      turns.run(async () => {
        started.push(index)
        if (index === 0) await first.promise
      }),
    )
    await settle()
    expect(turns.waiting()).toBe(39)
    first.open()
    await Promise.all(all)
    expect(started).toEqual(Array.from({ length: 40 }, (_, index) => index))
  })
})
