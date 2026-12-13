/**
 * One rule for every notification editor's Save: it waits until it KNOWS who
 * is saving and which targets are his, because both decide which stored
 * targets survive (`target-ownership.ts`). An errored read is never guessed
 * either way (Task 12 fix rounds 2–3).
 */
import { describe, expect, it } from 'vitest'
import { saveBlockReason, targetsReadState } from '../save-gate.js'

describe('saveBlockReason', () => {
  it('nothing blocks a known role with an answered list', () => {
    expect(saveBlockReason('admin', 'answered')).toBeUndefined()
    expect(saveBlockReason('not-admin', 'answered')).toBeUndefined()
  })
  it('a FAILED read is named before a pending one — it will not fix itself', () => {
    expect(saveBlockReason('unknown', 'pending')).toBe('role-unknown')
    expect(saveBlockReason('pending', 'failed')).toBe('targets-failed')
    expect(saveBlockReason('unknown', 'failed')).toBe('role-unknown')
  })
  it('a pending read blocks too', () => {
    expect(saveBlockReason('pending', 'answered')).toBe('role-pending')
    expect(saveBlockReason('admin', 'pending')).toBe('targets-pending')
  })
})

describe('targetsReadState', () => {
  it('an answer is answered, even beside a later error', () => {
    expect(targetsReadState({ data: [], isError: true })).toBe('answered')
  })
  it('no answer and an error is failed; no answer yet is pending', () => {
    expect(targetsReadState({ data: undefined, isError: true })).toBe('failed')
    expect(targetsReadState({ data: undefined, isError: false })).toBe('pending')
  })
})

describe('a partial list (buckets failed) blocks only a selection that holds a bucket', () => {
  const partial = { data: [], isError: false, bucketsFailed: true }
  it('own notifiers only: saves normally', () => {
    expect(targetsReadState(partial, ['n1'])).toBe('answered')
    expect(targetsReadState(partial)).toBe('answered')
  })
  it('a stored bucket target: blocked, so a save never drops it', () => {
    expect(targetsReadState(partial, ['n1', 'dominevo-bucket-b1'])).toBe('failed')
  })
  it('a full list never blocks, and pending stays pending', () => {
    expect(targetsReadState({ data: [], isError: false }, ['dominevo-bucket-b1'])).toBe('answered')
    expect(targetsReadState({ data: undefined, isError: false, bucketsFailed: true }, [])).toBe(
      'pending',
    )
  })
})
