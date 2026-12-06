import { describe, expect, it } from 'vitest'
import {
  blockedIdsOf,
  blockedNames,
  blocksView,
  draftChanged,
  isBlockableKind,
  parseBlockUsers,
  parseItemBlocks,
  parseSetAnswer,
  toggleUser,
  type ItemBlock,
} from '../media-blocks.js'

const block: ItemBlock = {
  itemId: 's1',
  title: 'Show',
  kind: 'series',
  users: [
    { id: 'u2', username: 'zed' },
    { id: 'u1', username: 'ann' },
  ],
}

describe('the picker draft', () => {
  it('a tap ticks and unticks one user', () => {
    expect(toggleUser([], 'u1')).toEqual(['u1'])
    expect(toggleUser(['u1', 'u2'], 'u1')).toEqual(['u2'])
  })
  it('does not mutate the draft it was given', () => {
    const draft = ['u1']
    toggleUser(draft, 'u2')
    expect(draft).toEqual(['u1'])
  })
  it('Save is offered only when the set differs, whatever the order', () => {
    expect(draftChanged(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(draftChanged(['a'], ['a', 'b'])).toBe(true)
    expect(draftChanged(['a', 'b'], ['a', 'c'])).toBe(true)
    expect(draftChanged([], [])).toBe(false)
  })
})

describe('blocked users', () => {
  it('names are sorted', () => expect(blockedNames(block.users)).toBe('ann, zed'))
  it('an item that is not blocked has no ids', () => {
    expect(blockedIdsOf([block], 's1')).toEqual(['u2', 'u1'])
    expect(blockedIdsOf([block], 'other')).toEqual([])
  })
  it('only a series or a movie is blockable', () => {
    expect(isBlockableKind('series')).toBe(true)
    expect(isBlockableKind('movie')).toBe(true)
    expect(isBlockableKind('episode')).toBe(false)
  })
})

describe('empty is not unanswered', () => {
  it('no answer yet is loading, never empty', () => {
    expect(blocksView({ data: undefined, isError: false })).toBe('loading')
  })
  it('a failed read is an error, never empty', () => {
    expect(blocksView({ data: undefined, isError: true })).toBe('error')
  })
  it('an answer of nothing is empty; an answer with rows is a list', () => {
    expect(blocksView({ data: [], isError: false })).toBe('empty')
    expect(blocksView({ data: [block], isError: false })).toBe('list')
  })
  it('a stale answer stays on screen while a refetch failed', () => {
    expect(blocksView({ data: [block], isError: true })).toBe('list')
  })
})

describe('answers are checked by hand', () => {
  it('a malformed answer is null (an error), never an empty list', () => {
    expect(parseItemBlocks({})).toBeNull()
    expect(parseItemBlocks([{ itemId: 1 }])).toBeNull()
    expect(parseItemBlocks([{ ...block, kind: 'album' }])).toBeNull()
    expect(parseBlockUsers([{ id: 'u1' }])).toBeNull()
    expect(parseSetAnswer(null)).toBeNull()
  })
  it('a good answer passes, an empty one is empty', () => {
    expect(parseItemBlocks([block])).toEqual([block])
    expect(parseItemBlocks([])).toEqual([])
    expect(parseBlockUsers([{ id: 'u1', username: 'ann' }])).toHaveLength(1)
    expect(parseSetAnswer({ itemId: 's1', userIds: [] })).toBe(true)
  })
})
