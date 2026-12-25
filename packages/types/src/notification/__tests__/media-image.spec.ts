/**
 * D1249 — a rule's picture is the clean scene, the subject crop, or none, and
 * a sender that predates it still saves.
 */
import { describe, expect, it } from 'vitest'
import {
  NcMediaImageSchema,
  NcMediaPolicySchema,
  NcRuleInputSchema,
  NcRulePatchSchema,
} from '../../capabilities/notification-rules.cap.js'
import type { NcRuleKind, NcRuleSectionSubject } from '../rule-kinds.js'
import {
  imageModesForKind,
  ncMediaPolicyError,
  normalizeNcMediaPolicy,
  resolveNcMediaImage,
} from '../media-image.js'

const DETECTION: NcRuleSectionSubject = { delivery: 'immediate', conditions: { classes: ['cat'] } }
const SOUND: NcRuleSectionSubject = {
  delivery: 'immediate',
  conditions: { audio: { labels: ['dog_bark'], hitPercent: 60, samplingSeconds: 10 } },
}

/** Every field no picture change may touch — each value a marker. */
const MARKERS = {
  gif: true,
  clip: true,
  clipPreRollSec: 7,
  clipPostRollSec: 11,
  clipSpeed: 3,
  profile: 'mid',
  linkedCameras: 'each',
} as const

describe('the picture of a rule that stores no choice', () => {
  it.each<NcRuleKind>([
    'detection',
    'sensor',
    'sound',
    'occupancy',
    'system',
    'alarm',
  ])('is the clean scene for a %s rule', (kind) => {
    expect(resolveNcMediaImage({}, kind)).toBe('clean')
  })

  it('stays absent when the policy is normalised: a default is never written as a choice', () => {
    expect(normalizeNcMediaPolicy({ gif: true }, DETECTION)).toEqual({ gif: true })
    expect(normalizeNcMediaPolicy({}, SOUND)).toEqual({})
  })
})

describe('a stored choice', () => {
  it.each(['clean', 'crop', 'none'] as const)('%s is kept on a detection rule', (image) => {
    expect(resolveNcMediaImage({ image }, 'detection')).toBe(image)
    expect(normalizeNcMediaPolicy({ image, ...MARKERS }, DETECTION)).toEqual({ image, ...MARKERS })
  })

  it('a crop on a sound rule reads as the clean scene, every other field kept', () => {
    expect(resolveNcMediaImage({ image: 'crop' }, 'sound')).toBe('clean')
    expect(normalizeNcMediaPolicy({ image: 'crop', ...MARKERS }, SOUND)).toEqual({
      image: 'clean',
      ...MARKERS,
    })
  })

  it('a crop is refused on save where the kind has no subject to cut out', () => {
    expect(ncMediaPolicyError({ image: 'crop' }, SOUND)).toMatch(/not available for a sound rule/)
    expect(ncMediaPolicyError({ image: 'crop' }, DETECTION)).toBeNull()
    expect(ncMediaPolicyError({}, SOUND)).toBeNull()
  })
})

describe('what an editor offers', () => {
  it('offers three modes, the default first, and never a crop for a sound', () => {
    expect(NcMediaImageSchema.options).toEqual(['clean', 'crop', 'none'])
    expect(imageModesForKind('detection')).toEqual(['clean', 'crop', 'none'])
    expect(imageModesForKind('sensor')).toEqual(['clean', 'crop', 'none'])
    expect(imageModesForKind('sound')).toEqual(['clean', 'none'])
    expect(imageModesForKind('system')).toEqual([])
  })
})

describe('an app older than D1249 still saves', () => {
  /** What it sends, spelled as it sends it. */
  const oldMedia: Readonly<Record<string, unknown>> = {
    image: 'scene-boxes',
    showTriggerZone: true,
    showSubjectPath: true,
    ...MARKERS,
  }

  it('its boxed scene is the clean scene, its drawing flags are dropped, the rest is kept', () => {
    expect(NcMediaPolicySchema.parse(oldMedia)).toEqual({ image: 'clean', ...MARKERS })
  })

  it('through a create and through a partial update alike', () => {
    const created = NcRuleInputSchema.parse({
      name: 'r',
      delivery: 'immediate',
      conditions: {},
      targets: [{ targetId: 't1' }],
      media: oldMedia,
    })
    expect(created.media).toEqual({ image: 'clean', ...MARKERS })
    expect(NcRulePatchSchema.parse({ media: oldMedia })).toEqual({
      media: { image: 'clean', ...MARKERS },
    })
  })

  it('a flag sent beside a crop leaves the crop as chosen', () => {
    expect(NcMediaPolicySchema.parse({ image: 'crop', showSubjectPath: true })).toEqual({
      image: 'crop',
    })
  })

  it('a value nobody ever sent is still refused', () => {
    expect(NcMediaPolicySchema.safeParse({ image: 'boxed' }).success).toBe(false)
    expect(NcMediaPolicySchema.safeParse({ image: 7 }).success).toBe(false)
  })
})
