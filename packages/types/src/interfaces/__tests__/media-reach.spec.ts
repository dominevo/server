import { describe, expect, it } from 'vitest'
import { isHubOwnedRequestHeader } from '../addon-data-plane.js'
import {
  CONNECTION_END_HEADER,
  CONNECTION_ID_HEADER,
  CONNECTION_OFFER_HEADER,
  CONNECTION_PLACE_HEADER,
  encodeMediaReach,
  hasPlace,
  LIVE_VIEW_PLACES,
  MEDIA_REACH_HEADER,
  type MediaReach,
  mediaConnectionStampOf,
  parseMediaReach,
} from '../media-reach.js'

const reach = (
  live: number[],
  recordings: number[],
  clips: number[],
  talk: number[],
): MediaReach => ({
  live: new Set(live),
  recordings: new Set(recordings),
  clips: new Set(clips),
  talk: new Set(talk),
})

describe('the places of one person', () => {
  const app = (count: number) => Array.from({ length: count }, () => 'app' as const)
  const views = (count: number) => Array.from({ length: count }, () => 'live-view' as const)

  it('lets the live view of a notification in when the app has every place', () => {
    expect(hasPlace(app(8), 'app', 8)).toBe(false)
    expect(hasPlace(app(8), 'live-view', 8)).toBe(true)
  })

  it('counts live views against the app, and gives them a few places only', () => {
    expect(hasPlace([...app(6), ...views(2)], 'app', 8)).toBe(false)
    expect(hasPlace([...app(5), ...views(2)], 'app', 8)).toBe(true)
    expect(hasPlace(views(LIVE_VIEW_PLACES - 1), 'live-view', 8)).toBe(true)
    expect(hasPlace(views(LIVE_VIEW_PLACES), 'live-view', 8)).toBe(false)
  })
})

describe('the media reach stamp', () => {
  it('keeps four lists apart, consecutive ids as ranges', () => {
    const value = reach([4, 1, 2, 3, 9], [], [7], [2])
    expect(encodeMediaReach(value)).toBe('live=1-4,9;recordings=;clips=7;talk=2')
    expect(parseMediaReach('live=1-4,9;recordings=;clips=7;talk=2')).toEqual(value)
  })

  it('refuses anything that is not a whole stamp', () => {
    for (const text of [
      '',
      'live=1',
      'live=1;recordings=1;clips=1',
      'recordings=1;live=1;clips=1;talk=1',
      'live=1;recordings=x;clips=1;talk=1',
      'live=4-1;recordings=;clips=;talk=',
      'live=1-999999999;recordings=;clips=;talk=',
      'live=1;recordings=;clips=;more=1',
      'live=1;recordings=;clips=;talk=;more=1',
      'live=*;recordings=;clips=;talk=',
    ]) {
      expect(parseMediaReach(text), text).toBeNull()
    }
  })

  it('does not travel when it is too long for a request head', () => {
    const scattered = Array.from({ length: 3000 }, (_, i) => 1000 + i * 2)
    expect(encodeMediaReach(reach(scattered, [], [], []))).toBeNull()
  })

  it('is read with the connection id, and only whole', () => {
    const headers = {
      [CONNECTION_ID_HEADER]: 'c1',
      [MEDIA_REACH_HEADER]: 'live=1;recordings=;clips=;talk=',
      [CONNECTION_PLACE_HEADER]: 'live-view',
    }
    expect(mediaConnectionStampOf({ headers })).toEqual({
      connectionId: 'c1',
      reach: reach([1], [], [], []),
      place: 'live-view',
    })
    const elsewhere = { ...headers, [CONNECTION_PLACE_HEADER]: 'somewhere' }
    expect(mediaConnectionStampOf({ headers: elsewhere })).toBeNull()
    expect(mediaConnectionStampOf({ headers: { [CONNECTION_ID_HEADER]: 'c1' } })).toBeNull()
    expect(
      mediaConnectionStampOf({ headers: { ...headers, [CONNECTION_ID_HEADER]: '' } }),
    ).toBeNull()
  })

  it('is written by the hub only', () => {
    for (const name of [
      MEDIA_REACH_HEADER,
      CONNECTION_ID_HEADER,
      CONNECTION_END_HEADER,
      CONNECTION_OFFER_HEADER,
      CONNECTION_PLACE_HEADER,
    ]) {
      expect(isHubOwnedRequestHeader(name.toUpperCase())).toBe(true)
    }
  })
})
