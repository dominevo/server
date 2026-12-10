import { describe, expect, it } from 'vitest'
import {
  AUDIO_LABEL_IDS,
  audioMatchOf,
  audioMatchProblem,
  audioMatchStored,
  DEFAULT_LOUD_DBFS,
  withAudioLabels,
  withAudioLoud,
  withAudioLoudDbfs,
  withAudioMinScore,
} from '../audio-match-model'

describe('what an audio source matches', () => {
  it('never offers silence: no fire carries it', () => {
    expect(AUDIO_LABEL_IDS).toContain('alarm')
    expect(AUDIO_LABEL_IDS).not.toContain('silence')
  })

  it('reads a stored source, an absent key being "not asked"', () => {
    expect(audioMatchOf({ loudDbfs: -30 })).toEqual({ labels: [], minScore: null, loudDbfs: -30 })
    expect(audioMatchOf({ labels: ['alarm'], minScore: 0.5 })).toEqual({
      labels: ['alarm'],
      minScore: 0.5,
      loudDbfs: null,
    })
  })

  it('stores only what is asked: no empty labels, no score without a label', () => {
    expect(audioMatchStored({ labels: [], minScore: 0.7, loudDbfs: -20 })).toEqual({
      loudDbfs: -20,
    })
    expect(audioMatchStored({ labels: ['dog'], minScore: null, loudDbfs: null })).toEqual({
      labels: ['dog'],
    })
    expect(audioMatchStored({ labels: ['dog'], minScore: 0.4, loudDbfs: -10 })).toEqual({
      labels: ['dog'],
      minScore: 0.4,
      loudDbfs: -10,
    })
  })

  it('asking for neither a label nor a loud noise is the one thing that cannot be saved', () => {
    expect(audioMatchProblem({ labels: [], minScore: null, loudDbfs: null })).toBe('empty')
    expect(audioMatchProblem({ labels: ['dog'], minScore: null, loudDbfs: null })).toBeNull()
    expect(audioMatchProblem({ labels: [], minScore: null, loudDbfs: -20 })).toBeNull()
  })

  it('drops the score with the last label, and keeps the offered order', () => {
    const scored = { labels: ['alarm'], minScore: 0.6, loudDbfs: null }
    expect(withAudioLabels(scored, [])).toEqual({ labels: [], minScore: null, loudDbfs: null })
    expect(withAudioLabels(scored, ['alarm', 'scream']).labels).toEqual(['scream', 'alarm'])
  })

  it('a zero score is "any score"', () => {
    const match = { labels: ['alarm'], minScore: 0.6, loudDbfs: null }
    expect(withAudioMinScore(match, 0).minScore).toBeNull()
    expect(withAudioMinScore(match, 0.25).minScore).toBe(0.25)
  })

  it('loud starts at the default level, keeps a level already set, and is bounded', () => {
    const quiet = { labels: [], minScore: null, loudDbfs: null }
    expect(withAudioLoud(quiet, true).loudDbfs).toBe(DEFAULT_LOUD_DBFS)
    expect(withAudioLoud({ ...quiet, loudDbfs: -42 }, true).loudDbfs).toBe(-42)
    expect(withAudioLoud({ ...quiet, loudDbfs: -42 }, false).loudDbfs).toBeNull()
    expect(withAudioLoudDbfs(quiet, 12).loudDbfs).toBe(0)
    expect(withAudioLoudDbfs(quiet, -250).loudDbfs).toBe(-100)
  })
})
