import { describe, expect, it } from 'vitest'
import { isHubOwnedRequestHeader } from '../addon-data-plane.js'
import {
  CONNECTION_END_HEADER,
  CONNECTION_ID_HEADER,
  CONNECTION_OFFER_HEADER,
  encodeMediaReach,
  MEDIA_REACH_HEADER,
  type MediaReach,
  mediaConnectionStampOf,
  parseMediaReach,
} from '../media-reach.js'

const reach = (live: number[], recordings: number[], clips: number[]): MediaReach => ({
  live: new Set(live),
  recordings: new Set(recordings),
  clips: new Set(clips),
})

describe('the media reach stamp', () => {
  it('keeps three lists apart, consecutive ids as ranges', () => {
    const value = reach([4, 1, 2, 3, 9], [], [7])
    expect(encodeMediaReach(value)).toBe('live=1-4,9;recordings=;clips=7')
    expect(parseMediaReach('live=1-4,9;recordings=;clips=7')).toEqual(value)
  })

  it('refuses anything that is not a whole stamp', () => {
    for (const text of [
      '',
      'live=1',
      'live=1;recordings=1',
      'recordings=1;live=1;clips=1',
      'live=1;recordings=x;clips=1',
      'live=4-1;recordings=;clips=',
      'live=1-999999999;recordings=;clips=',
      'live=1;recordings=;clips=;more=1',
      'live=*;recordings=;clips=',
    ]) {
      expect(parseMediaReach(text), text).toBeNull()
    }
  })

  it('does not travel when it is too long for a request head', () => {
    const scattered = Array.from({ length: 3000 }, (_, i) => 1000 + i * 2)
    expect(encodeMediaReach(reach(scattered, [], []))).toBeNull()
  })

  it('is read with the connection id, and only whole', () => {
    const headers = {
      [CONNECTION_ID_HEADER]: 'c1',
      [MEDIA_REACH_HEADER]: 'live=1;recordings=;clips=',
    }
    expect(mediaConnectionStampOf({ headers })).toEqual({
      connectionId: 'c1',
      reach: reach([1], [], []),
    })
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
    ]) {
      expect(isHubOwnedRequestHeader(name.toUpperCase())).toBe(true)
    }
  })
})
