import { describe, expect, it } from 'vitest'
import { AUDIO_MACRO_LABELS } from '../../catalogs/audio-classmap.js'
import {
  AUDIO_TRIGGER_LABELS,
  AudioTriggerSpecSchema,
  type AudioTriggerSpec,
  evaluateAudioTrigger,
} from '../audio-trigger.js'
import { AutomationWhenSchema } from '../when.js'

const classified = (over: Record<string, unknown> = {}) => ({
  deviceId: 7,
  timestamp: 1_000,
  origin: 'classified',
  className: 'scream',
  score: 0.8,
  dbfs: -30,
  ...over,
})

const level = (over: Record<string, unknown> = {}) => ({
  deviceId: 7,
  timestamp: 1_000,
  origin: 'level',
  className: null,
  score: null,
  dbfs: -12,
  ...over,
})

const labels: AudioTriggerSpec = { deviceId: 7, labels: ['scream', 'glass_breaking'] }
const loud: AudioTriggerSpec = { deviceId: 7, loudDbfs: -20 }

describe('evaluateAudioTrigger', () => {
  it('fires on a listed label and exposes deviceId, className, score, dbfs, origin', () => {
    const d = evaluateAudioTrigger(labels, classified())
    expect(d.kind).toBe('fire')
    expect(d.kind === 'fire' && d.vars).toEqual({
      deviceId: 7,
      className: 'scream',
      score: 0.8,
      dbfs: -30,
      origin: 'classified',
    })
  })

  it('rejects a label that is not listed, with the reason', () => {
    const d = evaluateAudioTrigger(labels, classified({ className: 'dog' }))
    expect(d.kind).toBe('reject')
    expect(d.kind === 'reject' && d.reason).toContain('dog')
  })

  it('minScore: a listed label under the score is rejected, at the score it fires', () => {
    const t: AudioTriggerSpec = { ...labels, minScore: 0.8 }
    expect(evaluateAudioTrigger(t, classified({ score: 0.79 })).kind).toBe('reject')
    expect(evaluateAudioTrigger(t, classified({ score: 0.8 })).kind).toBe('fire')
  })

  it('loud: fires at or over the threshold on a classified fire of ANY label, rejects under it', () => {
    expect(evaluateAudioTrigger(loud, classified({ className: 'dog', dbfs: -20 })).kind).toBe(
      'fire',
    )
    expect(evaluateAudioTrigger(loud, classified({ dbfs: -20.1 })).kind).toBe('reject')
  })

  it('loud: a level-only fire (no label, no score) matches at the threshold', () => {
    const d = evaluateAudioTrigger(loud, level())
    expect(d.kind).toBe('fire')
    expect(d.kind === 'fire' && d.vars).toEqual({
      deviceId: 7,
      className: null,
      score: null,
      dbfs: -12,
      origin: 'level',
    })
    expect(evaluateAudioTrigger(loud, level({ dbfs: -40 })).kind).toBe('reject')
  })

  it('a level-only fire never matches labels, whatever it claims to carry', () => {
    expect(evaluateAudioTrigger(labels, level()).kind).toBe('reject')
    expect(evaluateAudioTrigger(labels, level({ className: 'scream', score: 1 })).kind).toBe(
      'reject',
    )
  })

  it('labels OR loud: either one fires, so a loud unlabelled bang is not hidden by the labels', () => {
    const both: AudioTriggerSpec = { deviceId: 7, labels: ['scream'], loudDbfs: -20 }
    expect(evaluateAudioTrigger(both, level()).kind).toBe('fire')
    expect(evaluateAudioTrigger(both, classified({ dbfs: -60 })).kind).toBe('fire')
    expect(evaluateAudioTrigger(both, classified({ className: 'dog', dbfs: -60 })).kind).toBe(
      'reject',
    )
  })

  it('an unmeasured level (dbfs null) never counts as loud, and still matches its label', () => {
    expect(evaluateAudioTrigger(loud, classified({ dbfs: null })).kind).toBe('reject')
    const d = evaluateAudioTrigger(labels, classified({ dbfs: null }))
    expect(d.kind === 'fire' && d.vars.dbfs).toBeNull()
  })

  it('ignores another device without a trace', () => {
    expect(evaluateAudioTrigger(labels, classified({ deviceId: 8 })).kind).toBe('ignore')
  })

  it('a malformed event is named as one, with the device when it is readable', () => {
    expect(evaluateAudioTrigger(labels, classified({ deviceId: 'x' }))).toMatchObject({
      kind: 'malformed',
      deviceId: null,
    })
    expect(evaluateAudioTrigger(labels, classified({ origin: 'echo' }))).toMatchObject({
      kind: 'malformed',
      deviceId: 7,
    })
    expect(evaluateAudioTrigger(labels, classified({ className: 5 }))).toMatchObject({
      kind: 'malformed',
      deviceId: 7,
    })
    expect(evaluateAudioTrigger(labels, classified({ score: null }))).toMatchObject({
      kind: 'malformed',
      deviceId: 7,
    })
  })

  it('a level-only fire never passes a minimum score: unscored is not 0', () => {
    const anyScore: AudioTriggerSpec = { deviceId: 7, labels: ['scream'], minScore: 0 }
    const d = evaluateAudioTrigger(anyScore, level({ className: 'scream' }))
    expect(d.kind).toBe('reject')
    expect(d.kind === 'reject' && d.vars).toMatchObject({ className: null, score: null })
  })
})

describe('the audio source shape', () => {
  it('offers every macro label except silence, which no fire ever carries', () => {
    expect(AUDIO_TRIGGER_LABELS.map((l) => l.id)).toEqual(
      AUDIO_MACRO_LABELS.filter((l) => l.id !== 'silence').map((l) => l.id),
    )
  })

  it('needs labels and/or a loud threshold: neither, or an empty label list, is refused', () => {
    expect(AudioTriggerSpecSchema.safeParse({ deviceId: 7 }).success).toBe(false)
    expect(AudioTriggerSpecSchema.safeParse({ deviceId: 7, labels: [] }).success).toBe(false)
    expect(
      AudioTriggerSpecSchema.safeParse({ deviceId: 7, labels: [], loudDbfs: -20 }).success,
    ).toBe(false)
    expect(AudioTriggerSpecSchema.safeParse(labels).success).toBe(true)
    expect(AudioTriggerSpecSchema.safeParse(loud).success).toBe(true)
  })

  it('refuses a label outside the vocabulary, silence, and a minScore with no labels', () => {
    expect(AudioTriggerSpecSchema.safeParse({ deviceId: 7, labels: ['yodel'] }).success).toBe(false)
    expect(AudioTriggerSpecSchema.safeParse({ deviceId: 7, labels: ['silence'] }).success).toBe(
      false,
    )
    expect(
      AudioTriggerSpecSchema.safeParse({ deviceId: 7, loudDbfs: -20, minScore: 0.5 }).success,
    ).toBe(false)
  })

  it('the when tree takes an audio leaf and applies the same rule', () => {
    expect(AutomationWhenSchema.safeParse({ kind: 'audio', ...labels }).success).toBe(true)
    expect(AutomationWhenSchema.safeParse({ kind: 'audio', deviceId: 7 }).success).toBe(false)
  })

  it('a source with no camera matches no event, whatever it hears', () => {
    const decision = evaluateAudioTrigger(
      { labels: ['alarm'], loudDbfs: -90 },
      { deviceId: 7, origin: 'classified', className: 'alarm', score: 0.9, dbfs: -5 },
    )
    expect(decision.kind).toBe('ignore')
  })

  it('a leaf with no camera is refused, and says the camera is what is missing', () => {
    const parsed = AutomationWhenSchema.safeParse({ kind: 'audio', labels: ['alarm'] })
    expect(parsed.success).toBe(false)
    const paths = parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'))
    expect(paths).toContain('deviceId')
  })
})
