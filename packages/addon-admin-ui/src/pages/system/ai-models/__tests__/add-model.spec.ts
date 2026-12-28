import type { LlmListModelsResult } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { afterCreate, readingOf } from '../add-model'

const live = (models: Extract<LlmListModelsResult, { ok: true }>['models']): LlmListModelsResult => ({
  ok: true,
  source: 'live',
  models,
})

describe('what the server says of a typed model', () => {
  it('told, silent and not listed are three answers', () => {
    const result = live([{ id: 'birch-14', features: { vision: true } }, { id: 'mine-7b' }])
    expect(readingOf(result, ' birch-14 ', false)).toMatchObject({ kind: 'told', sees: true })
    expect(readingOf(result, 'mine-7b', false)).toMatchObject({ kind: 'silent' })
    expect(readingOf(result, 'other', false)).toMatchObject({ kind: 'not-listed' })
  })

  it('a built-in list in the place of the service is no answer of the service', () => {
    const result: LlmListModelsResult = { ok: true, source: 'catalog', models: [{ id: 'sky' }] }
    expect(readingOf(result, 'sky', false)).toMatchObject({ kind: 'failed', why: 'network' })
    expect(readingOf(result, 'sky', true)).toMatchObject({ kind: 'silent' })
  })

  it('a server without a list has not failed', () => {
    const result: LlmListModelsResult = { ok: false, code: 'unsupported', message: 'no list' }
    expect(readingOf(result, 'sky', false)).toEqual({ kind: 'unlisted-server' })
  })
})

describe('what is said to the hub after the record exists', () => {
  const none = { chat: true, pictures: false, 'home-questions': false, 'home-changes': false }
  const all = { chat: true, pictures: true }
  const chatOnly = { chat: true, pictures: false }
  it('nothing, when the hub already knows it all', () => {
    expect(afterCreate({ ...none, pictures: true }, all)).toEqual({ declare: [], home: [] })
  })
  it('a declaration for what nobody knows, and off for what was switched off', () => {
    expect(afterCreate({ ...none, pictures: true }, chatOnly).declare).toEqual([
      { ability: 'pictures', on: true },
    ])
    expect(afterCreate({ ...none, chat: false }, all).declare).toEqual([
      { ability: 'chat', on: false },
      { ability: 'pictures', on: false },
    ])
  })
  it('nothing of a chat the hub holds back until its test', () => {
    const nobody = { chat: false, pictures: false }
    expect(afterCreate(none, nobody).declare).toEqual([])
    expect(afterCreate({ ...none, chat: false }, nobody).declare).toEqual([])
  })
  it('no changes in a home it may not read', () => {
    expect(afterCreate({ ...none, 'home-changes': true }, chatOnly).home).toEqual([])
  })
})
