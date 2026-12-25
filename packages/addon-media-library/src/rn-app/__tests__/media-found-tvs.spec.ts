/**
 * The TVs found on the network, the pure part: the hub's answer read defensively, what the group
 * says for each state of the search, and which rows it draws while TVs are being added.
 */
import { describe, expect, it } from 'vitest'
import {
  AddFoundTvRefusalSchema,
  type CastTarget,
  deviceManagerCapability,
  type FoundTv,
  type TvSearch,
} from '@dominevo/types'
import { EN } from '../i18n/en.js'
import { IT } from '../i18n/it.js'
import {
  addRefusalKey,
  type FoundTvAdd,
  foundNote,
  foundRows,
  heldBack,
  newerSearch,
  parseAddFoundTv,
  parseTvSearch,
} from '../media-found-tvs.js'
import { TV_SEARCH_CAP, TV_SEARCH_METHODS } from '../use-found-tvs.js'

const found = (id: string, over: Partial<FoundTv> = {}): FoundTv => ({
  id,
  name: `TV ${id}`,
  model: null,
  addonId: 'provider-dlna',
  addonName: 'DLNA',
  playsVideo: true,
  ...over,
})
const search = (over: Partial<TvSearch> = {}): TvSearch => ({
  state: 'finished',
  startedAt: 1,
  finishedAt: 2,
  providers: 'available',
  found: [],
  notSearched: [],
  switchedOff: [],
  ...over,
})
const target = (deviceId: number, over: Partial<CastTarget> = {}): CastTarget => ({
  deviceId,
  name: 'TV',
  state: 'idle',
  awaitingFirstReading: false,
  busy: false,
  sessionId: null,
  ...over,
})

describe('the answer of the search', () => {
  it('is read as the hub sent it', () => {
    const wire = search({ found: [found('a', { model: 'VX-43' })], notSearched: ['Chromecast'] })
    expect(parseTvSearch(wire)).toEqual(wire)
    const off = search({ switchedOff: ['DLNA'] })
    expect(parseTvSearch(off)).toEqual(off)
    // a hub that does not tell them apart yet
    const { switchedOff: _none, ...older } = search()
    expect(parseTvSearch(older)?.switchedOff).toEqual([])
  })
  it('is null when the hub answered nothing or something unreadable, never "none found"', () => {
    for (const raw of [null, undefined, [], 'x', { state: 'odd' }])
      expect(parseTvSearch(raw)).toBeNull()
  })
  it('keeps "no answer to give" apart from an empty list, an unreadable list included', () => {
    expect(parseTvSearch(search({ found: null }))?.found).toBeNull()
    expect(parseTvSearch({ ...search(), found: 'x' })?.found).toBeNull()
    expect(parseTvSearch(search())?.found).toEqual([])
  })
  it('an availability it does not know is unknown, never "none"', () => {
    expect(parseTvSearch({ ...search(), providers: 'new' })?.providers).toBe('unknown')
  })
})

describe('two reads of the search', () => {
  it('a read of an older search does not replace a newer one, any other read does', () => {
    const [older, newer] = [search({ startedAt: 1 }), search({ startedAt: 2 })]
    const idle = search({ state: 'idle', startedAt: null, found: null })
    expect(newerSearch(newer, older)).toBe(newer)
    expect(newerSearch(older, newer)).toBe(newer)
    expect(newerSearch(null, older)).toBe(older)
    // the hub started again and knows of no search
    expect(newerSearch(newer, idle)).toBe(idle)
    expect(newerSearch(newer, null)).toBeNull()
  })
})

describe('what the group says', () => {
  const note = (over: Partial<TvSearch>) =>
    foundNote({ phase: 'started', readFailed: false, search: search(over) })
  it('nothing found only from a search that finished, asked everybody and found nothing', () => {
    expect(note({})).toBe('nothing')
    expect(note({ state: 'searching', finishedAt: null })).toBe('searching')
    expect(note({ state: 'failed' })).toBe('failed')
    expect(note({ state: 'idle', found: null })).toBe('unknown')
    expect(note({ found: null })).toBe('unknown')
    expect(note({ notSearched: ['DLNA'] })).toBe('partial')
    expect(note({ switchedOff: ['DLNA'] })).toBe('nothing')
    expect(note({ notSearched: ['Chromecast'], switchedOff: ['DLNA'] })).toBe('partial')
    expect(note({ providers: 'none' })).toBe('no-addon')
    expect(note({ providers: 'off' })).toBe('addon-off')
    expect(note({ providers: 'unknown' })).toBe('unknown')
  })
  it('a search on its way, refused or not readable is not an answer', () => {
    expect(foundNote({ phase: 'starting', readFailed: false, search: null })).toBe('searching')
    expect(foundNote({ phase: 'refused', readFailed: false, search: search() })).toBe('unknown')
    expect(foundNote({ phase: 'started', readFailed: true, search: search() })).toBe('unknown')
    expect(foundNote({ phase: 'started', readFailed: false, search: null })).toBe('unknown')
  })
  it('says nothing beside the TVs it found', () => {
    expect(note({ found: [found('a')] })).toBeNull()
  })
})

describe('the rows', () => {
  const adds = (...entries: [string, FoundTvAdd][]) => new Map(entries)
  it('one TV reachable both ways is two rows', () => {
    const list = [found('a'), found('b', { name: 'TV a', addonName: 'Chromecast' })]
    expect(foundRows(list, adds(), []).map((r) => r.tv.addonName)).toEqual(['DLNA', 'Chromecast'])
  })
  it('an added TV stays busy until the hub has read it, then leaves the group', () => {
    const list = [found('a'), found('b')]
    const added = adds(['a', { tv: found('a'), step: 'added', deviceId: 9 }])
    const steps = (targets: CastTarget[]) =>
      foundRows(list, added, targets).map((r) => [r.tv.id, r.step])
    expect(steps([])).toEqual([
      ['a', 'adding'],
      ['b', 'offered'],
    ])
    expect(steps([target(9, { awaitingFirstReading: true, state: 'unknown' })])[0]).toEqual([
      'a',
      'adding',
    ])
    expect(steps([target(9)])).toEqual([['b', 'offered']])
    // a reading that says "off" is a reading
    expect(steps([target(9, { state: 'off' })])).toEqual([['b', 'offered']])
  })
  it('a TV being added is still drawn when the search no longer lists it', () => {
    const adding = adds(['a', { tv: found('a'), step: 'adding' }])
    expect(foundRows([], adding, []).map((r) => r.step)).toEqual(['adding'])
    expect(foundRows(null, adding, []).map((r) => r.step)).toEqual(['adding'])
  })
  it('an added TV the hub never lists is said to be late, not busy for ever', () => {
    const late = adds(['a', { tv: found('a'), step: 'late', deviceId: 9 }])
    expect(foundRows([found('a')], late, []).map((r) => r.step)).toEqual(['late'])
    expect(foundRows([found('a')], late, [target(9)])).toEqual([])
    // listed but not read yet: from now on it is a row of the list above
    const unread = target(9, { awaitingFirstReading: true })
    expect(foundRows([found('a')], late, [unread])).toEqual([])
    expect(heldBack(late, unread)).toBe(false)
  })
  it('a TV just added is held back from the list above only until it is read', () => {
    const added = adds(['a', { tv: found('a'), step: 'added', deviceId: 9 }])
    expect(heldBack(added, target(9, { awaitingFirstReading: true }))).toBe(true)
    expect(heldBack(added, target(9))).toBe(false)
    expect(heldBack(added, target(8, { awaitingFirstReading: true }))).toBe(false)
  })
})

describe('adding', () => {
  it('reads the device, or the reason', () => {
    expect(parseAddFoundTv({ ok: true, deviceId: 4, alreadyAdded: false })).toEqual({
      ok: true,
      deviceId: 4,
    })
    expect(parseAddFoundTv({ ok: false, reason: 'failed' })).toEqual({
      ok: false,
      reason: 'failed',
    })
    for (const raw of [null, {}, { ok: true }, { ok: false }])
      expect(parseAddFoundTv(raw)).toEqual({ ok: false, reason: 'unanswered' })
  })
  it.each([...AddFoundTvRefusalSchema.options, 'unanswered'])('"%s" has its own sentence', (r) => {
    const key = addRefusalKey(r)
    expect(EN.strings[key]).toBeTruthy()
    expect(IT.strings[key]).toBeTruthy()
    expect(key).not.toBe(addRefusalKey('something-new'))
  })
  it('a reason it does not know still has a sentence', () => {
    expect(EN.strings[addRefusalKey('something-new')]).toBeTruthy()
  })
})

describe('the capability the group calls', () => {
  it('every method exists on the hub and is for administrators', () => {
    expect(deviceManagerCapability.name).toBe('device-manager')
    expect(TV_SEARCH_CAP).toBe('deviceManager')
    for (const m of TV_SEARCH_METHODS)
      expect(deviceManagerCapability.methods[m].auth, m).toBe('admin')
  })
})
