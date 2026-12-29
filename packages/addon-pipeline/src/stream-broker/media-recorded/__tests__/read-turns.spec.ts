import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { ReadTurns } from '../read-turns.js'

const collected = async (): Promise<void> => {
  setFlagsFromString('--expose_gc')
  const collect: unknown = runInNewContext('gc')
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    if (typeof collect === 'function') collect()
  }
}

describe('the reads of a stream', () => {
  it('are not kept by the queue once they were handed over', async () => {
    const lane = new ReadTurns().lane()
    const read = async (): Promise<WeakRef<Uint8Array>> => {
      const bytes = await lane.run(async () => new Uint8Array(1_000_000))
      return new WeakRef(bytes)
    }
    const kept = await Promise.all(Array.from({ length: 10 }, read))
    await collected()
    expect(kept.filter((ref) => ref.deref() !== undefined)).toEqual([])
    lane.close()
  })

  it('come back to nobody once the stream is closed, those at work and those that wait', async () => {
    const lane = new ReadTurns().lane()
    const reads = [1, 2].map(() => lane.run(() => new Promise<Uint8Array>(() => {})))
    const ends = Promise.allSettled(reads)
    lane.close()
    expect((await ends).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
    await expect(lane.run(async () => new Uint8Array(1))).rejects.toThrow('closed')
  })
})
