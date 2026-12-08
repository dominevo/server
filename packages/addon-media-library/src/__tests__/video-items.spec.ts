import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLocalReader } from '../sidecars.js'
import { dateOfText, titleOfVideoFile, videoItems } from '../video-items.js'

const MTIME = Date.UTC(2020, 0, 1)

describe('video items of a videos root', () => {
  let root: string

  const put = (rel: string, body = 'x'): string => {
    const path = join(root, rel)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, body)
    utimesSync(path, MTIME / 1000, MTIME / 1000)
    return path
  }
  const scan = async (paths: readonly string[]) =>
    (await videoItems([{ root, paths }], createLocalReader(), async () => MTIME)).items
  const byTitle = <T extends { title: string }>(items: readonly T[], title: string): T => {
    const found = items.find((item) => item.title === title)
    if (found === undefined) throw new Error(`no item titled ${title}`)
    return found
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dominevo-videos-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('makes a first-level folder an album, sends deeper files to it, keeps root files loose', async () => {
    const loose = put('standalone.mp4')
    const direct = put('Chan/a.mp4')
    const deep = put('Chan/2024/05/b.mp4')
    const other = put('Other/c.mkv')
    const items = await scan([loose, direct, deep, other])
    const chan = byTitle(items, 'Chan')
    expect(chan.kind).toBe('album')
    expect(chan.topLevel).toBe(true)
    expect(chan.parentId).toBeNull()
    expect(chan.filePath).toBeNull()
    expect(items.filter((item) => item.kind === 'album').map((item) => item.title)).toEqual(
      expect.arrayContaining(['Chan', 'Other']),
    )
    const inChan = items.filter((item) => item.parentId === chan.id)
    expect(inChan.map((item) => item.filePath).toSorted()).toEqual([deep, direct].toSorted())
    expect(inChan.every((item) => item.kind === 'video' && !item.topLevel)).toBe(true)
    const solo = byTitle(items, 'standalone')
    expect(solo.kind).toBe('video')
    expect(solo.topLevel).toBe(true)
    expect(solo.parentId).toBeNull()
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length)
  })

  it('strips the date prefix and the [id] suffix from the title', () => {
    expect(titleOfVideoFile('2024-05-01 - My talk [dQw4w9WgXcQ]')).toBe('My talk')
    expect(titleOfVideoFile('Plain name')).toBe('Plain name')
    expect(titleOfVideoFile('2024-05-01')).toBe('2024-05-01')
    expect(titleOfVideoFile('Part [1] of it')).toBe('Part [1] of it')
  })

  it('takes the nfo title and plot over the file name', async () => {
    const path = put('Chan/2024-05-01 - From name [abc].mp4')
    put(
      'Chan/2024-05-01 - From name [abc].nfo',
      '<movie><title>From nfo</title><plot>About</plot></movie>',
    )
    const items = await scan([path])
    const video = items.find((item) => item.kind === 'video')
    expect(video?.title).toBe('From nfo')
    expect(video?.overview).toBe('About')
    const bare = await scan([put('Chan/2024-05-01 - Only name [abc].mp4')])
    expect(bare.find((item) => item.kind === 'video')?.title).toBe('Only name')
  })

  it('dates a video by nfo, then file-name date, then mtime', async () => {
    const withNfo = put('Chan/2024-05-01 - a.mp4')
    put(
      'Chan/2024-05-01 - a.nfo',
      '<movie><title>a</title><premiered>2023-03-02</premiered></movie>',
    )
    const named = put('Chan/2024-06-15 - b.mp4')
    const plain = put('Chan/c.mp4')
    const items = await scan([withNfo, named, plain])
    const at = (path: string) => items.find((item) => item.filePath === path)?.publishedAt
    expect(at(withNfo)).toBe(Date.UTC(2023, 2, 2))
    expect(at(named)).toBe(Date.UTC(2024, 5, 15))
    expect(at(plain)).toBe(MTIME)
    expect(dateOfText('2024-13-40')).toBeNull()
  })

  it('uses the sibling image of the same stem as the poster, and lets the album fall back to its newest video', async () => {
    const older = put('Chan/2024-01-01 - old.mp4')
    const newer = put('Chan/2024-09-01 - new.mp4')
    put('Chan/2024-01-01 - old.jpg')
    put('Chan/2024-09-01 - new.JPG')
    put('Chan/stray.png')
    const items = await scan([older, newer])
    const poster = (path: string) => items.find((item) => item.filePath === path)?.posterSource
    expect(poster(older)).toBe(`local:${join(root, 'Chan/2024-01-01 - old.jpg')}`)
    expect(poster(newer)).toBe(`local:${join(root, 'Chan/2024-09-01 - new.JPG')}`)
    expect(byTitle(items, 'Chan').posterSource).toBe(poster(newer))
    expect(byTitle(await scan([put('Solo/x.mp4')]), 'x').posterSource).toBeNull()
  })

  it('prefers folder.jpg or poster.jpg of the album over a video poster', async () => {
    const video = put('Chan/2024-09-01 - new.mp4')
    put('Chan/2024-09-01 - new.jpg')
    put('Chan/Poster.jpg')
    const items = await scan([video])
    expect(byTitle(items, 'Chan').posterSource).toBe(`local:${join(root, 'Chan/Poster.jpg')}`)
  })
})
