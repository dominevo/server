import { describe, expect, it } from 'vitest'
import {
  addFreeUserName,
  lockCandidatesState,
  toggleMethod,
  toggleUserMatch,
  userMatchKey,
} from '../lock-principal-model'

const summary = (name: string | null, userRef: string | null, lastAt: number) => ({
  name,
  userRef,
  method: 'pin' as const,
  lastAt,
})

describe('lockCandidatesState', () => {
  it('no lock chosen is idle, never empty', () => {
    expect(lockCandidatesState([]).status).toBe('idle')
  })

  it('one unanswered read keeps the whole state pending', () => {
    const state = lockCandidatesState([
      {
        deviceId: 1,
        isPending: false,
        isError: false,
        data: { principals: [], complete: true },
      },
      { deviceId: 2, isPending: true, isError: false, data: undefined },
    ])
    expect(state.status).toBe('pending')
  })

  it('a mixed result keeps the answered candidates and flags the failure; an error needs EVERY read failed', () => {
    const state = lockCandidatesState([
      { deviceId: 1, isPending: false, isError: true, data: undefined },
      {
        deviceId: 2,
        isPending: false,
        isError: false,
        data: { principals: [summary('Alice', '1', 5)], complete: true },
      },
    ])
    if (state.status !== 'ready') throw new Error('expected ready')
    expect(state.someFailed).toBe(true)
    expect(state.candidates.map((c) => c.match)).toEqual([{ name: 'Alice' }])
  })

  it('a failed read is an error, not an empty list', () => {
    const state = lockCandidatesState([
      { deviceId: 1, isPending: false, isError: true, data: undefined },
    ])
    expect(state.status).toBe('error')
  })

  it('an answered empty read is ready with no candidates', () => {
    const state = lockCandidatesState([
      {
        deviceId: 1,
        isPending: false,
        isError: false,
        data: { principals: [], complete: true },
      },
    ])
    expect(state).toEqual({
      status: 'ready',
      candidates: [],
      complete: true,
      someFailed: false,
    })
  })

  it('merges one name across locks (newest wins), keeps a nameless slot by slot, newest first', () => {
    const state = lockCandidatesState([
      {
        deviceId: 1,
        isPending: false,
        isError: false,
        data: {
          principals: [summary('Alice', '3', 10), summary(null, '9', 5)],
          complete: false,
        },
      },
      {
        deviceId: 2,
        isPending: false,
        isError: false,
        data: { principals: [summary(' alice ', null, 20)], complete: true },
      },
    ])
    if (state.status !== 'ready') throw new Error('expected ready')
    expect(state.complete).toBe(false)
    expect(state.candidates.map((c) => c.match)).toEqual([
      { name: 'alice' },
      { ref: { deviceId: 1, userRef: '9' } },
    ])
  })
})

describe('user match edits', () => {
  it('toggles a match in and out, comparing names case-insensitively', () => {
    const on = toggleUserMatch([], { name: 'Alice' })
    expect(on).toEqual([{ name: 'Alice' }])
    expect(toggleUserMatch(on, { name: ' alice' })).toEqual([])
  })

  it('a typed name is trimmed; blank and duplicates add nothing', () => {
    expect(addFreeUserName([], '  Bob ')).toEqual([{ name: 'Bob' }])
    expect(addFreeUserName([{ name: 'Bob' }], 'bob')).toEqual([{ name: 'Bob' }])
    expect(addFreeUserName([], '   ')).toEqual([])
  })

  it('keys a ref by lock and slot', () => {
    expect(userMatchKey({ ref: { deviceId: 4, userRef: '2' } })).toBe('ref:4:2')
  })
})

describe('toggleMethod', () => {
  const order = ['pin', 'rfid', 'face'] as const
  it('adds in catalogue order and removes', () => {
    expect(toggleMethod(order, ['face'], 'pin')).toEqual(['pin', 'face'])
    expect(toggleMethod(order, ['pin', 'face'], 'pin')).toEqual(['face'])
  })
})
