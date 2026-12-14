import { describe, expect, it } from 'vitest'
import { bytesQuantity, bytesText, durationText, wholePercent } from '../shared/format.js'
import { listOf, num, str, type Parser } from '../shared/parse.js'
import { known, readStateOf } from '../shared/read-model.js'

const parseNames: Parser<readonly string[]> = listOf(str)

describe('a read, as the screens see it', () => {
  it('is pending until the hub answers: not-yet-known is not empty', () => {
    const state = readStateOf({ status: 'pending', data: undefined, error: null }, parseNames)
    expect(state).toEqual({ status: 'pending' })
    expect(known(state)).toBeNull()
  })
  it('an answer with nothing in it is ready and empty', () => {
    expect(readStateOf({ status: 'success', data: [], error: null }, parseNames)).toEqual({
      status: 'ready',
      data: [],
      staleDetail: null,
    })
  })
  it('a failed read is an error with the hub message', () => {
    expect(
      readStateOf({ status: 'error', data: undefined, error: { message: 'boom' } }, parseNames),
    ).toEqual({
      status: 'error',
      reason: 'failed',
      detail: 'boom',
    })
  })
  it('a hub without the method is unavailable, not empty', () => {
    expect(readStateOf({ status: 'success', data: null, error: null }, parseNames)).toMatchObject({
      status: 'error',
      reason: 'unavailable',
    })
  })
  it('an answer in another shape is malformed', () => {
    expect(
      readStateOf({ status: 'success', data: { nope: 1 }, error: null }, parseNames),
    ).toMatchObject({ status: 'error', reason: 'malformed' })
  })
  it('a refresh that fails keeps the previous answer, marked stale', () => {
    expect(
      readStateOf({ status: 'error', data: ['a'], error: { message: 'offline' } }, parseNames),
    ).toEqual({
      status: 'ready',
      data: ['a'],
      staleDetail: 'offline',
    })
  })
})

describe('parsing and formatting', () => {
  it('a number that is not finite is not a number', () => {
    expect(num(Number.NaN)).toBeNull()
    expect(num('3')).toBeNull()
    expect(num(0)).toBe(0)
  })
  it('a list with one bad item is refused whole', () => {
    expect(parseNames(['a', 1])).toBeNull()
  })
  it('bytes pick their unit; a missing measurement stays missing', () => {
    expect(bytesQuantity(512)).toEqual({ value: 512, unit: 'B' })
    expect(bytesText(1536)).toBe('1.5 KB')
    expect(bytesText(16 * 1024 ** 3)).toBe('16 GB')
    expect(bytesText(null)).toBeNull()
    expect(bytesText(-1)).toBeNull()
  })
  it('percent and duration', () => {
    expect(wholePercent(31.6)).toBe(32)
    expect(wholePercent(null)).toBeNull()
    expect(durationText(59)).toBe('59s')
    expect(durationText(3_700)).toBe('1h 1m')
    expect(durationText(90_000)).toBe('1d 1h')
    expect(durationText(null)).toBeNull()
  })
})
