import { describe, expect, it } from 'vitest'
import {
  acceptRun,
  createAudioMarkerDetector,
  mergeFindings,
  neighboursOf,
  votesRequired,
  type AudioWindowJob,
  type MarkerEpisode,
} from '../markers.js'
import {
  alignFingerprints,
  consensusOf,
  fingerprintOf,
  FRAMES_PER_SEC,
  SAMPLE_RATE,
  type AlignedRun,
} from '../markers-audio.js'
import { audioWindowArgs, samplesOf } from '../markers-ffmpeg.js'
import { recordingLogger } from './helpers.js'

/** A small deterministic generator: a spec's "randomness" must be the same on every run. */
function prng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

interface Theme {
  readonly atSec: number
  readonly lengthSec: number
  /** Two episodes with the same seed carry the same tune. */
  readonly seed: number
}

/** Quiet noise bed unique to the episode, with the given tunes (changing chords of 3 tones) on top. */
function episodeAudio(seed: number, seconds: number, themes: readonly Theme[]): Int16Array {
  const out = new Int16Array(Math.round(seconds * SAMPLE_RATE))
  const noise = prng(seed)
  for (let i = 0; i < out.length; i += 1) out[i] = Math.round((noise() - 0.5) * 800)
  for (const theme of themes) {
    const tune = prng(theme.seed)
    const first = Math.round(theme.atSec * SAMPLE_RATE)
    const chordLength = Math.round(0.25 * SAMPLE_RATE)
    for (let at = 0; at < theme.lengthSec * SAMPLE_RATE; at += chordLength) {
      const chord = [0, 1, 2].map(() => ({
        hz: 300 + tune() * 3000,
        amp: 3000 + tune() * 5000,
      }))
      for (let i = 0; i < chordLength && first + at + i < out.length; i += 1) {
        let sample = out[first + at + i] ?? 0
        for (const { hz, amp } of chord)
          sample += amp * Math.sin((2 * Math.PI * hz * (at + i)) / SAMPLE_RATE)
        out[first + at + i] = Math.max(-32768, Math.min(32767, Math.round(sample)))
      }
    }
  }
  return out
}

describe('the audio fingerprint', () => {
  it('is deterministic and one hash per 64 ms hop', () => {
    const pcm = episodeAudio(1, 10, [])
    const a = fingerprintOf(pcm)
    expect(Array.from(fingerprintOf(pcm).hashes)).toEqual(Array.from(a.hashes))
    expect(FRAMES_PER_SEC).toBe(15.625)
    expect(a.hashes.length).toBe(Math.floor((pcm.length - 2048) / 512) + 1)
  })

  it('marks digital silence so it can never match', () => {
    const silence = fingerprintOf(new Int16Array(SAMPLE_RATE * 10))
    expect(Array.from(silence.loud).every((energy) => energy === 0)).toBe(true)
  })
})

describe('aligning two episodes', () => {
  it('finds the tune shared at different offsets, with the right start in each', async () => {
    const tune: Theme = { atSec: 0, lengthSec: 25, seed: 99 }
    const a = fingerprintOf(episodeAudio(1, 80, [{ ...tune, atSec: 5 }]))
    const b = fingerprintOf(episodeAudio(2, 80, [{ ...tune, atSec: 31 }]))
    const run = await alignFingerprints(a, b)
    expect(run).not.toBeNull()
    expect(run?.aStartSec).toBeCloseTo(5, 0)
    expect(run?.bStartSec).toBeCloseTo(31, 0)
    expect((run?.aEndSec ?? 0) - (run?.aStartSec ?? 0)).toBeGreaterThan(22)
    expect((run?.aEndSec ?? 0) - (run?.aStartSec ?? 0)).toBeLessThan(28)
  })

  it('finds nothing between two episodes that share no sound', async () => {
    const a = fingerprintOf(episodeAudio(1, 80, [{ atSec: 5, lengthSec: 25, seed: 11 }]))
    const b = fingerprintOf(episodeAudio(2, 80, [{ atSec: 5, lengthSec: 25, seed: 12 }]))
    expect(await alignFingerprints(a, b)).toBeNull()
  })
})

function runFrom(aStartSec: number, aEndSec: number): AlignedRun {
  return { aStartSec, aEndSec, bStartSec: 0, bEndSec: 0, density: 1 }
}

describe('the consensus of the neighbours', () => {
  it('takes the largest cluster within 4 s and the median of its members', () => {
    const picked = consensusOf([
      runFrom(10, 40),
      runFrom(11, 41),
      runFrom(13, 43),
      runFrom(60, 90),
      null,
    ])
    expect(picked).toEqual({ startSec: 11, endSec: 41, votes: 3 })
  })

  it('has no consensus when nothing aligned', () => {
    expect(consensusOf([null, null])).toBeNull()
  })

  it('does not merge runs further apart than the tolerance', () => {
    expect(consensusOf([runFrom(10, 40), runFrom(20, 50)])?.votes).toBe(1)
  })
})

describe('the acceptance rule', () => {
  const intro = { minSec: 15, maxSec: 120, windowStartSec: 0, windowEndSec: 300 }
  const credits = { minSec: 30, maxSec: 120, windowStartSec: 2000, windowEndSec: 2400 }
  const consensus = (startSec: number, endSec: number, votes: number) => ({
    startSec,
    endSec,
    votes,
  })

  it('asks 3 votes of 4 neighbours, all but one (at least 2) of fewer', () => {
    expect([0, 1, 2, 3, 4].map(votesRequired)).toEqual([2, 2, 2, 2, 3])
    expect(acceptRun(consensus(10, 40, 3), 4, intro)).not.toBeNull()
    expect(acceptRun(consensus(10, 40, 2), 4, intro)).toBeNull()
    expect(acceptRun(consensus(10, 40, 2), 3, intro)).not.toBeNull()
    expect(acceptRun(consensus(10, 40, 1), 3, intro)).toBeNull()
    expect(acceptRun(consensus(10, 40, 1), 1, intro)).toBeNull()
  })

  it('keeps an opening to 15..120 s', () => {
    expect(acceptRun(consensus(10, 24.9, 4), 4, intro)).toBeNull()
    expect(acceptRun(consensus(10, 25, 4), 4, intro)).toEqual({ startSec: 10, endSec: 25 })
    expect(acceptRun(consensus(10, 130, 4), 4, intro)).not.toBeNull()
    expect(acceptRun(consensus(10, 130.1, 4), 4, intro)).toBeNull()
  })

  it('keeps an ending to 30..120 s, in episode seconds, inside the tail window', () => {
    expect(acceptRun(consensus(10, 39, 4), 4, credits)).toBeNull()
    expect(acceptRun(consensus(10, 40, 4), 4, credits)).toEqual({ startSec: 2010, endSec: 2040 })
    expect(acceptRun(consensus(10, 131, 4), 4, credits)).toBeNull()
    expect(acceptRun(consensus(380, 410, 4), 4, credits)).toBeNull()
  })

  it('compares an episode with at most 4 neighbours, nearest first, both sides', () => {
    expect(neighboursOf(2, 6)).toEqual([1, 3, 0, 4])
    expect(neighboursOf(0, 6)).toEqual([1, 2, 3, 4])
    expect(neighboursOf(0, 2)).toEqual([1])
    expect(neighboursOf(0, 1)).toEqual([])
  })
})

describe('merging detectors', () => {
  it('fills a field only where an earlier detector left it null', () => {
    const audio = { intro: { startSec: 5, endSec: 60 }, credits: null }
    const video = { intro: { startSec: 1, endSec: 2 }, credits: { startSec: 2300 } }
    expect(mergeFindings([audio, video])).toEqual({
      intro: { startSec: 5, endSec: 60 },
      credits: { startSec: 2300 },
    })
    expect(mergeFindings([audio])).toEqual(audio)
    expect(mergeFindings([])).toEqual({ intro: null, credits: null })
  })
})

describe('the ffmpeg door', () => {
  it('reads one audio stream of one window as 8 kHz mono PCM on stdout', () => {
    const args = audioWindowArgs({
      inputPath: '/tv/a.mkv',
      audioOrdinal: 1,
      startSec: 12.345,
      durationSec: 600,
    })
    expect(args.join(' ')).toContain('-ss 12.35 -t 600.00 -i file:/tv/a.mkv -map 0:a:1')
    expect(args.join(' ')).toContain('-ac 1 -ar 8000 -f s16le pipe:1')
  })

  it('turns little-endian bytes into samples and drops a trailing odd byte', () => {
    expect(Array.from(samplesOf(Buffer.from([1, 0, 0xff, 0xff, 7])))).toEqual([1, -1])
  })
})

/** The reference algorithm brackets a theme to a couple of seconds: its gap and density rules let a run creep. */
function expectNear(actual: number | undefined, expected: number): void {
  expect(actual).toBeDefined()
  expect(Math.abs((actual ?? 1e9) - expected)).toBeLessThanOrEqual(2.5)
}

// Pure computation over five episodes of generated audio: about 1 s alone, several on a loaded machine.
describe('the audio detector over a season', { timeout: 30_000 }, () => {
  const DURATION = 400
  const headThemeAt = [5, 12, 3, 20, 9]
  const tailThemeAt = [345, 350, 347, 352, 348]

  function season(perEpisode: (index: number) => Theme[]): {
    readonly episodes: MarkerEpisode[]
    readonly read: (job: AudioWindowJob) => Promise<Int16Array>
  } {
    const audio = new Map<string, Int16Array>()
    const episodes: MarkerEpisode[] = headThemeAt.map((_, index) => {
      const path = `/tv/s01e0${index + 1}.mkv`
      audio.set(path, episodeAudio(100 + index, DURATION, perEpisode(index)))
      return { itemId: `s:e:${index + 1}`, path, durationSec: DURATION, audioOrdinal: 0 }
    })
    return {
      episodes,
      read: async (job) => {
        const all = audio.get(job.inputPath)
        if (all === undefined) throw new Error('no such file')
        const from = Math.round(job.startSec * SAMPLE_RATE)
        return all.slice(from, from + Math.round(job.durationSec * SAMPLE_RATE))
      },
    }
  }

  const themes = (index: number): Theme[] => [
    { atSec: headThemeAt[index] ?? 0, lengthSec: 25, seed: 7 },
    { atSec: tailThemeAt[index] ?? 0, lengthSec: 40, seed: 8 },
  ]

  async function detect(rig: ReturnType<typeof season>) {
    const detector = createAudioMarkerDetector({ read: rig.read, logger: recordingLogger() })
    return detector.detect({ seriesId: 's', seasonNumber: 1, episodes: rig.episodes }, new Map())
  }

  it('finds the opening and the ending of every episode where its tune is', async () => {
    const found = await detect(season(themes))
    for (const [index, atIntro] of headThemeAt.entries()) {
      const marker = found.get(`s:e:${index + 1}`)
      expectNear(marker?.intro?.startSec, atIntro)
      expect((marker?.intro?.endSec ?? 0) - (marker?.intro?.startSec ?? 0)).toBeGreaterThan(20)
      expectNear(marker?.credits?.startSec, tailThemeAt[index] ?? 0)
    }
  })

  it('gives the episode without the tune nothing, and the others still get theirs', async () => {
    const found = await detect(season((index) => (index === 2 ? [] : themes(index))))
    expect(found.get('s:e:3')).toEqual({ intro: null, credits: null })
    expectNear(found.get('s:e:1')?.intro?.startSec, 5)
    expectNear(found.get('s:e:5')?.credits?.startSec, 348)
  })

  it('gives nothing when only two other episodes agree', async () => {
    const found = await detect(season((index) => (index < 3 ? themes(index) : [])))
    for (const marker of found.values()) expect(marker).toEqual({ intro: null, credits: null })
  })

  it('gives no opening for a tune shorter than 15 s, and no ending for one under 30 s', async () => {
    const found = await detect(
      season((index) => [
        { atSec: headThemeAt[index] ?? 0, lengthSec: 12, seed: 7 },
        { atSec: tailThemeAt[index] ?? 0, lengthSec: 25, seed: 8 },
      ]),
    )
    for (const marker of found.values()) expect(marker).toEqual({ intro: null, credits: null })
  })

  it('fails the season, naming the episode, when one cannot be read: nothing is judged on the rest', async () => {
    const rig = season(themes)
    const logger = recordingLogger()
    const detector = createAudioMarkerDetector({
      read: async (job) => {
        if (job.inputPath.includes('e04')) throw new Error('broken file')
        return rig.read(job)
      },
      logger,
    })
    await expect(
      detector.detect({ seriesId: 's', seasonNumber: 1, episodes: rig.episodes }, new Map()),
    ).rejects.toThrow('1 of 5 episodes unreadable')
    const warned = logger.lines.find((line) => line.message.includes('could not be read'))
    expect(warned?.tags).toMatchObject({ seriesId: 's', season: 1, itemId: 's:e:4' })
  })

  it('treats ffmpeg answering no audio as unreadable too', async () => {
    const rig = season(themes)
    const detector = createAudioMarkerDetector({
      read: async () => new Int16Array(0),
      logger: recordingLogger(),
    })
    await expect(
      detector.detect({ seriesId: 's', seasonNumber: 1, episodes: rig.episodes }, new Map()),
    ).rejects.toThrow('unreadable')
  })
})
