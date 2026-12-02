import type { ListedAddonEventKind, NcHistorySubject } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  addonEventKindIdOf,
  declaredPayloadKeys,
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
    deviceId: 0,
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
