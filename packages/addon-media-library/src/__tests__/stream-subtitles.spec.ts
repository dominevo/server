import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LibraryStream } from '@dominevo/types'
import {
  MAX_SUBTITLE_RENDITIONS,
  servableSubtitleFiles,
  streamSubtitles,
} from '../stream-subtitles.js'
import { SUBTITLE_MAX_BYTES } from '../subtitle-plane.js'

const track = (index: number, codec: string, more: Partial<LibraryStream> = {}): LibraryStream => ({
  index,
  kind: 'subtitle',
  codec,
  profile: null,
  language: null,
  channels: null,
  bitDepth: null,
  hdr: null,
  width: null,
  height: null,
  isDefault: false,
  isForced: false,
  title: null,
  isHearingImpaired: false,
  ...more,
})

describe('the subtitle renditions of a stream', () => {
  it('lists the text tracks of the file, then the files beside it, each by a name of its own', () => {
    const made = streamSubtitles(
      [
        track(2, 'ass', { language: 'ita' }),
        track(3, 'subrip', { language: 'ita', isForced: true }),
        track(4, 'hdmv_pgs_subtitle', { language: 'eng' }),
        track(5, 'mov_text', { language: 'ger' }),
        track(6, 'dvd_subtitle'),
        track(7, 'webvtt'),
        track(8, 'ssa', { language: 'ita' }),
      ],
      [{ id: 'aaa', language: 'it', forced: false }],
    )
    expect(made).toEqual([
      {
        name: 'Italian',
        language: 'it',
        forced: false,
        source: { kind: 'embedded', stream: 2, format: 'ass' },
      },
      {
        name: 'Italian (forced)',
        language: 'it',
        forced: true,
        source: { kind: 'embedded', stream: 3, format: 'srt' },
      },
      {
        name: 'German',
        language: 'de',
        forced: false,
        source: { kind: 'embedded', stream: 5, format: 'srt' },
      },
      {
        name: 'Subtitles',
        language: null,
        forced: false,
        source: { kind: 'embedded', stream: 7, format: 'srt' },
      },
      {
        name: 'Italian 2',
        language: 'it',
        forced: false,
        source: { kind: 'embedded', stream: 8, format: 'ass' },
      },
      {
        name: 'Italian (file)',
        language: 'it',
        forced: false,
        source: { kind: 'file', id: 'aaa' },
      },
    ])
  })

  it('never names a rendition with what a file says about itself', () => {
    const [made] = streamSubtitles([], [{ id: 'a', language: 'xx"\n,', forced: false }])
    expect(made).toMatchObject({ name: 'Subtitles (file)', language: null })
  })

  it('never fails on a tag a file invented: its base language, or none', () => {
    const tags = ['en-sdh', 'eng-sdh', 'it-sub', 'de-ger', 'pt_br', 'english-sdh', '-', '']
    const made = streamSubtitles(
      tags.map((language, i) => track(i + 2, 'subrip', { language })),
      [{ id: 'a', language: 'en-sdh', forced: false }],
    )
    expect(made.map((one) => one.language)).toEqual([
      ...['en', 'en', 'it', 'de', 'pt', null, null, null],
      'en',
    ])
  })

  it("names a track with the title the file gives it, safe inside the playlist's quotes", () => {
    const made = streamSubtitles(
      [
        track(2, 'ass', { language: 'chi', title: 'chs[AAA]' }),
        track(3, 'subrip', { language: 'chi', title: 'chs[BBB]' }),
        track(4, 'subrip', { language: 'chi', title: 'chs[BBB]' }),
        track(5, 'subrip', { language: 'chi', title: ' a "quoted",\r\nbroken\u2028title ' }),
        track(6, 'subrip', { title: 'x'.repeat(300), isForced: true }),
        track(7, 'subrip', { language: 'chi', title: '"\n' }),
      ],
      [],
    )
    expect(made.map((entry) => entry.name)).toEqual([
      'Chinese · chs[AAA]',
      'Chinese · chs[BBB]',
      'Chinese · chs[BBB] 2',
      'Chinese · a quoted, broken title',
      `Subtitles · ${'x'.repeat(60)} (forced)`,
      'Chinese',
    ])
  })

  it('offers a bounded number', () => {
    const many = Array.from({ length: 100 }, (_, i) => track(i + 2, 'subrip'))
    expect(streamSubtitles(many, [])).toHaveLength(MAX_SUBTITLE_RENDITIONS)
  })
})

describe('the subtitle files a stream may read', () => {
  it('are those inside the folders that are served, and not too large to be subtitles', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dominevo-stream-subs-')))
    try {
      const films = join(dir, 'films')
      mkdirSync(films)
      writeFileSync(join(films, 'a.srt'), 'x')
      writeFileSync(join(films, 'big.srt'), Buffer.alloc(SUBTITLE_MAX_BYTES + 1))
      writeFileSync(join(dir, 'outside.srt'), 'x')
      symlinkSync(join(dir, 'outside.srt'), join(films, 'link.srt'))
      const sidecar = (name: string) => ({
        ...{ id: name, filePath: join(films, name), language: null, forced: false },
        ...{ format: 'srt' as const, label: 'x' },
      })
      const found = await servableSubtitleFiles(
        ['a.srt', 'big.srt', 'link.srt', 'gone.srt'].map(sidecar),
        [films],
      )
      expect(found).toEqual([
        { id: 'a.srt', path: join(films, 'a.srt'), format: 'srt', language: null, forced: false },
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
