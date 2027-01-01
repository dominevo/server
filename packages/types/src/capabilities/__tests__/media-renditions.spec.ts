import { describe, expect, it } from 'vitest'
import {
  AUTOMATIC_UP_DWELL_MS,
  MEDIA_RENDITIONS,
  type MediaQualityOffer,
  mediaRenditionBytes,
  mediaRenditionKbps,
  offeredMediaRenditions,
  pickAutomaticQuality,
} from '../media-renditions.js'

describe('the renditions of a film', () => {
  it('weigh what the approved drawing says: 1.8 GB, 900 MB and 450 MB an hour', () => {
    const anHour = MEDIA_RENDITIONS.map(({ id }) => mediaRenditionBytes(id, 3600, 1))
    expect(anHour).toEqual([1_800_000_000, 900_000_000, 450_000_000])
    expect(MEDIA_RENDITIONS.map(mediaRenditionKbps)).toEqual([4000, 2000, 1000])
  })

  it('every sound track kept weighs its own rate, and a film without sound weighs none', () => {
    // 128 kilobits a second for an hour: 57.6 MB a track.
    expect(mediaRenditionBytes('720p', 3600, 3)).toBe(1_800_000_000 + 2 * 57_600_000)
    expect(mediaRenditionBytes('720p', 3600, 0)).toBe(1_800_000_000 - 57_600_000)
    expect(mediaRenditionBytes('360p', 3600, 2)).toBe(450_000_000 + 43_200_000)
  })

  it('are never larger than the film, nor the film itself', () => {
    expect(offeredMediaRenditions({ width: 3840, height: 2160 })).toEqual(['720p', '480p', '360p'])
    expect(offeredMediaRenditions({ width: 1280, height: 720 })).toEqual(['480p', '360p'])
    expect(offeredMediaRenditions({ width: 854, height: 480 })).toEqual(['360p'])
    expect(offeredMediaRenditions({ width: 640, height: 360 })).toEqual([])
  })

  it('a wide film is judged by the side that is larger than the box', () => {
    expect(offeredMediaRenditions({ width: 1920, height: 800 })).toEqual(['720p', '480p', '360p'])
    expect(offeredMediaRenditions({ width: 1280, height: 534 })).toEqual(['480p', '360p'])
  })

  it('a size that is not known offers none', () => {
    expect(offeredMediaRenditions({ width: null, height: 1080 })).toEqual([])
  })
})

describe('the quality Automatic watches at', () => {
  const offers: MediaQualityOffer[] = [
    { quality: 'original', kbps: 12_000 },
    { quality: '720p', kbps: 4000 },
    { quality: '480p', kbps: 2000 },
    { quality: '360p', kbps: 1000 },
  ]
  const pick = (
    measuredKbps: number | null,
    current: MediaQualityOffer['quality'] | null = null,
    sinceChangeMs: number | null = null,
  ) => pickAutomaticQuality({ offers, measuredKbps, current, sinceChangeMs })

  it('starts with the film itself when nothing was measured', () => {
    expect(pick(null)).toBe('original')
  })

  it('starts with the best the measured line carries with room to spare', () => {
    expect(pick(50_000)).toBe('original')
    expect(pick(17_000)).toBe('720p')
    expect(pick(3500)).toBe('480p')
    expect(pick(300)).toBe('360p')
  })

  it('stays where it is between the two margins: no going back and forth', () => {
    // 5000 carries 720p (4600 needed to keep it) and would not have been enough to take it (6000).
    expect(pick(5000, '720p', AUTOMATIC_UP_DWELL_MS * 10)).toBe('720p')
    expect(pick(5000, '480p', AUTOMATIC_UP_DWELL_MS * 10)).toBe('480p')
  })

  it('goes down at once, and as far as needed', () => {
    expect(pick(4500, '720p', 1000)).toBe('480p')
    expect(pick(1300, 'original', 1000)).toBe('360p')
    expect(pick(100, '360p', 1000)).toBe('360p')
  })

  it('goes up only after a while, and only with room to spare', () => {
    expect(pick(50_000, '480p', AUTOMATIC_UP_DWELL_MS - 1)).toBe('480p')
    expect(pick(50_000, '480p', AUTOMATIC_UP_DWELL_MS)).toBe('original')
    expect(pick(7000, '480p', AUTOMATIC_UP_DWELL_MS)).toBe('720p')
  })

  describe('a film whose own rate is not known', () => {
    // Not known is not "too heavy": at home the hub would make a smaller picture of a film the
    // line carries many times over. It is the film itself, unless the line does not even carry
    // the best smaller picture, by the same margins as every other step.
    const unknown: MediaQualityOffer[] = [{ quality: 'original', kbps: null }, ...offers.slice(1)]
    const pickUnknown = (
      measuredKbps: number,
      current: MediaQualityOffer['quality'] | null = null,
      sinceChangeMs: number | null = null,
    ) => pickAutomaticQuality({ offers: unknown, measuredKbps, current, sinceChangeMs })

    it('starts as the film itself on a line that carries the best smaller picture', () => {
      expect(pickUnknown(90_000)).toBe('original')
      expect(pickUnknown(6000)).toBe('original')
    })

    it('starts smaller on a line that does not', () => {
      expect(pickUnknown(5999)).toBe('480p')
      expect(pickUnknown(300)).toBe('360p')
    })

    it('is left only when the line no longer carries the best smaller picture', () => {
      expect(pickUnknown(4600, 'original', 1000)).toBe('original')
      expect(pickUnknown(4599, 'original', 1000)).toBe('480p')
    })

    it('is gone back to after a while, on a line that carries the best smaller picture', () => {
      expect(pickUnknown(6000, '720p', AUTOMATIC_UP_DWELL_MS)).toBe('original')
      expect(pickUnknown(5999, '720p', AUTOMATIC_UP_DWELL_MS)).toBe('720p')
      expect(pickUnknown(6000, '720p', AUTOMATIC_UP_DWELL_MS - 1)).toBe('720p')
    })

    it('is the film itself on any line when nothing smaller is offered', () => {
      const alone: MediaQualityOffer[] = [{ quality: 'original', kbps: null }]
      expect(
        pickAutomaticQuality({
          offers: alone,
          measuredKbps: 1,
          current: null,
          sinceChangeMs: null,
        }),
      ).toBe('original')
    })
  })

  it('keeps what is being watched when it is measured no more', () => {
    expect(pick(null, '480p', 5000)).toBe('480p')
  })
})
