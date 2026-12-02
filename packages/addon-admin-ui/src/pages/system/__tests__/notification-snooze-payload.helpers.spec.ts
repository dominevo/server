import type { ListedAddonEventKind, NcHistorySubject } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  addonEventKindIdOf,
  declaredPayloadKeys,
  payloadFilterIncomplete,
  payloadMatchFrom,
  payloadMatchLabel,
  snoozablePayload,
} from '../notification-snooze-payload.helpers'

const KIND: ListedAddonEventKind = {
  id: 'series-scraper/new-episode',
  addonId: 'series-scraper',
  nodeId: 'hub',
  kind: 'new-episode',
  label: { key: 'k', en: 'New episode' },
  group: 'integrations',
  noise: false,
  payload: {
    type: 'object',
    properties: { series: { type: 'string' }, season: { type: 'integer' } },
  },
}

function subject(payload: unknown, kind = 'addon-event'): NcHistorySubject {
  return {
    className: '',
    zones: [],
    timestamp: 1,
    systemEvent: {
      kind: kind === 'addon-event' ? 'addon-event' : 'node-offline',
      subject: `addon-event:${KIND.id}`,
      title: 't',
      body: 'b',
      data: { payload },
    },
  }
}

describe('snoozablePayload', () => {
  it('offers the declared scalar keys the event carries', () => {
    expect(snoozablePayload(subject({ series: 'X', season: 2 }), [KIND])).toEqual([
      { key: 'series', value: 'X' },
      { key: 'season', value: '2' },
    ])
  })
  it('never offers an undeclared key, a non-scalar or an empty value', () => {
    expect(snoozablePayload(subject({ series: '', season: { a: 1 }, extra: 'z' }), [KIND])).toEqual(
      [],
    )
  })
  it('offers nothing for a row that is not an addon event', () => {
    expect(snoozablePayload(subject({ series: 'X' }, 'other'), [KIND])).toEqual([])
    expect(addonEventKindIdOf(subject({}, 'other'))).toBeUndefined()
  })
  it('offers nothing while the kind registry has not answered', () => {
    expect(snoozablePayload(subject({ series: 'X' }), [])).toEqual([])
  })
})

describe('declaredPayloadKeys / payloadMatchLabel', () => {
  it('lists the keys of the named kinds only, sorted', () => {
    expect(declaredPayloadKeys([KIND], [KIND.id])).toEqual(['season', 'series'])
    expect(declaredPayloadKeys([KIND], ['other/x'])).toEqual([])
  })
  it('labels a filter like the digest does', () => {
    expect(payloadMatchLabel({ series: 'X', season: '2' })).toBe('series = X, season = 2')
  })
})

describe('unrestricted rule: the union of every kind', () => {
  const OTHER: ListedAddonEventKind = {
    ...KIND,
    id: 'x/y',
    kind: 'y',
    payload: { type: 'object', properties: { show: { type: 'string' } } },
  }
  it('offers every declared key when the rule names no kind', () => {
    expect(declaredPayloadKeys([KIND, OTHER], [])).toEqual(['season', 'series', 'show'])
  })
})

describe('half-filled payload filter', () => {
  it('is incomplete when a key is picked with an empty or blank value', () => {
    expect(payloadFilterIncomplete('series', '')).toBe(true)
    expect(payloadFilterIncomplete('series', '   ')).toBe(true)
  })
  it('is complete with a value, or with no key at all', () => {
    expect(payloadFilterIncomplete('series', 'X')).toBe(false)
    expect(payloadFilterIncomplete('', '')).toBe(false)
  })
  it('sends no payloadMatch for an incomplete filter, a trimmed one for a complete one', () => {
    expect(payloadMatchFrom('series', ' ')).toBeUndefined()
    expect(payloadMatchFrom('series', ' X ')).toEqual({ series: 'X' })
  })
})
