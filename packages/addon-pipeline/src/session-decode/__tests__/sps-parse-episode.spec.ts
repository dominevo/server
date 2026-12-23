import { describe, expect, it } from 'vitest'
import { SpsParseEpisode } from '../sps-parse-episode.js'

describe('SpsParseEpisode', () => {
  it('warns at the first failure, debugs the repeats, says info when it parses again', () => {
    const lines: Array<{ line: string; level: string | undefined }> = []
    const episode = new SpsParseEpisode((line, level) => lines.push({ line, level }))
    episode.record({ status: 'parsed' })
    episode.record({ status: 'not-attempted' })
    expect(lines).toEqual([])
    episode.record({ status: 'failed', code: -22 })
    episode.record({ status: 'failed', code: -22 })
    episode.record({ status: 'failed', code: -22 })
    expect(lines.map((l) => l.level)).toEqual(['warn', 'debug', 'debug'])
    expect(lines[0]?.line).toContain('SPS parse from SDP extradata failed (-22)')
    episode.record({ status: 'failed', code: -1 })
    expect(lines.at(-1)?.level).toBe('warn')
    episode.record({ status: 'parsed' })
    expect(lines.at(-1)?.level).toBe('info')
    episode.record({ status: 'parsed' })
    expect(lines).toHaveLength(5)
  })

  it('says a long failure again, with how long and how many dials', () => {
    let t = 0
    const lines: Array<{ line: string; level: string | undefined }> = []
    const episode = new SpsParseEpisode((line, level) => lines.push({ line, level }), () => t)
    episode.record({ status: 'failed', code: -22 })
    t = 6 * 60 * 60 * 1000
    episode.record({ status: 'failed', code: -22 })
    expect(lines.map((l) => l.level)).toEqual(['warn', 'warn'])
    expect(lines[1]?.line).toContain('still failing after 360 min, 2 dials')
  })
})

