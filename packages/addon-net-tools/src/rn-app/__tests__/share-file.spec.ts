import { describe, expect, it } from 'vitest'
import { BROWSER_SHARE_MAX_BYTES } from '../file-limits.js'
import {
  canOfferShare,
  isShareOf,
  shareEnd,
  shareFraction,
  shareSizes,
  startShare,
} from '../share-file.js'

const FILE = { hostId: 'h1', shareId: 's1', path: 'a/film.mp4' }
const MB = 1024 * 1024

describe('whether Share is offered', () => {
  it('only where a panel exists', () => {
    expect(canOfferShare({ available: false, browser: false, size: 1 })).toBe(false)
    expect(canOfferShare({ available: true, browser: false, size: 900 * MB })).toBe(true)
  })
  it('a browser shares up to its limit; above it there is Download', () => {
    const at = (size: number | null) => canOfferShare({ available: true, browser: true, size })
    expect(at(BROWSER_SHARE_MAX_BYTES)).toBe(true)
    expect(at(BROWSER_SHARE_MAX_BYTES + 1)).toBe(false)
    expect(at(null)).toBe(true)
  })
})

describe('the card while the copy comes', () => {
  it('says how much came, of how much', () => {
    const share = { ...startShare(FILE, 'film.mp4', 182 * MB), receivedBytes: 64 * MB }
    expect(shareSizes(share)).toEqual({ received: '64 MB', total: '182 MB' })
    expect(shareFraction(share)).toBeCloseTo(0.35, 2)
  })
  it('never invents a total', () => {
    const share = startShare(FILE, 'film.mp4', null)
    expect(shareSizes(share).total).toBeNull()
    expect(shareFraction(share)).toBeNull()
  })
  it('belongs to one file', () => {
    const share = startShare(FILE, 'film.mp4', 1)
    expect(isShareOf(share, FILE)).toBe(true)
    expect(isShareOf(share, { ...FILE, shareId: 's2' })).toBe(false)
    expect(isShareOf(null, FILE)).toBe(false)
  })
})

describe('how a share ends', () => {
  it('a closed panel says nothing, whichever way it closed', () => {
    expect(shareEnd('shared')).toEqual({ kind: 'over' })
    expect(shareEnd('cancelled')).toEqual({ kind: 'over' })
  })
  it('a browser that waited too long asks for a tap; the rest is a problem with a name', () => {
    expect(shareEnd('needs-tap')).toEqual({ kind: 'tap' })
    expect(shareEnd('unavailable')).toMatchObject({ kind: 'problem' })
    expect(shareEnd('failed')).toEqual({ kind: 'problem', reason: 'not-delivered' })
  })
})
