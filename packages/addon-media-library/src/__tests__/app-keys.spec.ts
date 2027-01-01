import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readOpenSubtitlesKey } from '../app-keys.js'
import { recordingLogger } from './helpers.js'

describe('the key delivered with the build', () => {
  let dir: string
  let path: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dominevo-appkeys-'))
    path = join(dir, 'app-keys.json')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('is read from the file beside the built code', () => {
    writeFileSync(path, JSON.stringify({ opensubtitles: 'KEY-abc-123' }))
    expect(readOpenSubtitlesKey(path, recordingLogger())).toBe('KEY-abc-123')
  })

  it('is null in a build without the file', () => {
    const logger = recordingLogger()
    expect(readOpenSubtitlesKey(path, logger)).toBeNull()
    expect(logger.lines.filter((line) => line.level === 'warn')).toEqual([])
  })

  for (const content of [
    'not json KEY-abc-123',
    '{"opensubtitles":""}',
    '{"other":"KEY-abc-123"}',
  ]) {
    it(`is null, and said without the content, for ${content}`, () => {
      writeFileSync(path, content)
      const logger = recordingLogger()
      expect(readOpenSubtitlesKey(path, logger)).toBeNull()
      expect(logger.lines.some((line) => line.level === 'warn')).toBe(true)
      expect(JSON.stringify(logger.lines)).not.toContain('KEY-abc-123')
    })
  }
})
