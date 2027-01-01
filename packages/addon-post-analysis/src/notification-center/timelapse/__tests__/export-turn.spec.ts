/**
 * One time-lapse export at a time (planning#1742): the turn line itself.
 */
import { describe, expect, it } from 'vitest'
import { createExportTurns, ExportTurnFullError, type ExportTurnStart } from '../export-turn.js'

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

  it('refuses a turn when the line is full, and takes one again when it has room', async () => {
    const turns = createExportTurns({ now: () => 0, maxWaiting: 1 })
    const first = gate()
    const running = turns.run(() => first.promise)
    await settle()
    const waiting = turns.run(async () => 'second')
    await expect(turns.run(async () => 'third')).rejects.toBeInstanceOf(ExportTurnFullError)
    first.open()
    await running
    await expect(waiting).resolves.toBe('second')
    await expect(turns.run(async () => 'fourth')).resolves.toBe('fourth')
  })
})
