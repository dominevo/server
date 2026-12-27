import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetDigests } from '../asset-digests'

const sha = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex')
/** A clock far past the write: the file counts as settled. */
const LATER = () => Date.now() + 60_000

describe('AssetDigests', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'asset-digests-')))
    file = path.join(dir, 'index.native.js')
    fs.writeFileSync(file, 'build one')
  })
  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const reads = () => vi.spyOn(fs.promises, 'open')

  it('answers the sha256 and the size, for a file longer than one chunk', async () => {
    const big = Buffer.alloc(300_000, 'abc')
    fs.writeFileSync(file, big)
    expect(await new AssetDigests().digestOf(file)).toEqual({ sha256: sha(big), bytes: 300_000 })
  })

  it('an unchanged file is read once', async () => {
    const digests = new AssetDigests({ now: LATER })
    const open = reads()
    await digests.digestOf(file)
    await digests.digestOf(file)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('callers that ask together share one read', async () => {
    const digests = new AssetDigests()
    const open = reads()
    const answers = await Promise.all([1, 2, 3].map(() => digests.digestOf(file)))
    expect(open).toHaveBeenCalledTimes(1)
    expect(new Set(answers.map((a) => a.sha256))).toEqual(new Set([sha('build one')]))
  })

  it('follows a file replaced with the same size and the same mtime', async () => {
    const digests = new AssetDigests({ now: LATER })
    const date = new Date('2020-01-01T00:00:00Z')
    fs.utimesSync(file, date, date)
    await digests.digestOf(file)
    const next = path.join(dir, 'next')
    fs.writeFileSync(next, 'build two')
    fs.utimesSync(next, date, date)
    fs.renameSync(next, file)
    expect(await digests.digestOf(file)).toEqual({ sha256: sha('build two'), bytes: 9 })
  })

  it('follows a file rewritten in place with its mtime put back', async () => {
    const digests = new AssetDigests({ now: LATER })
    const date = new Date('2020-01-01T00:00:00Z')
    fs.utimesSync(file, date, date)
    await digests.digestOf(file)
    await new Promise((resolve) => setTimeout(resolve, 20))
    fs.writeFileSync(file, 'build two')
    fs.utimesSync(file, date, date)
    expect((await digests.digestOf(file)).sha256).toBe(sha('build two'))
  })

  it('does not remember a file that changed a moment ago', async () => {
    const digests = new AssetDigests({ now: () => Date.now() })
    await digests.digestOf(file)
    expect(await digests.peek(file)).toBeNull()
  })

  it('peek answers only for the file as it is now, and reads no content', async () => {
    const digests = new AssetDigests({ now: LATER })
    const open = reads()
    expect(await digests.peek(file)).toBeNull()
    expect(open).not.toHaveBeenCalled()
    await digests.digestOf(file)
    expect((await digests.peek(file))?.sha256).toBe(sha('build one'))
    fs.writeFileSync(file, 'a longer build')
    expect(await digests.peek(file)).toBeNull()
  })

  it('keeps at most maxEntries files, dropping the one unused for longest', async () => {
    const digests = new AssetDigests({ now: LATER, maxEntries: 2 })
    const [a, b, c] = ['a', 'b', 'c'].map((name) => {
      const at = path.join(dir, name)
      fs.writeFileSync(at, name)
      return at
    })
    if (a === undefined || b === undefined || c === undefined) throw new Error('no files')
    await digests.digestOf(a)
    await digests.digestOf(b)
    await digests.digestOf(a)
    await digests.digestOf(c)
    expect(await digests.peek(b)).toBeNull()
    expect(await digests.peek(a)).not.toBeNull()
    expect(await digests.peek(c)).not.toBeNull()
  })

  /** Runs `change` after the nth opened file was measured and before its content is read. */
  function changeUnderRead(change: () => void, times: number): void {
    const real = fs.promises.open.bind(fs.promises)
    let left = times
    vi.spyOn(fs.promises, 'open').mockImplementation(async (...args) => {
      const handle = await real(...args)
      const read = handle.createReadStream.bind(handle)
      vi.spyOn(handle, 'createReadStream').mockImplementation((options) => {
        if (left > 0) {
          left -= 1
          change()
        }
        return read(options)
      })
      return handle
    })
  }

  it('a file that changes under the read is read again', async () => {
    changeUnderRead(() => fs.appendFileSync(file, '!'), 1)
    expect(await new AssetDigests().digestOf(file)).toEqual({
      sha256: sha('build one!'),
      bytes: 10,
    })
  })

  it('a file that changes under every read has no digest', async () => {
    changeUnderRead(() => fs.appendFileSync(file, '!'), 99)
    await expect(new AssetDigests().digestOf(file)).rejects.toThrow('changed while it was read')
  })

  it('an empty, a missing and a non-regular file have no digest, and are asked again', async () => {
    const digests = new AssetDigests({ now: LATER })
    fs.writeFileSync(file, '')
    await expect(digests.digestOf(file)).rejects.toThrow('empty file')
    await expect(digests.digestOf(path.join(dir, 'gone.js'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    await expect(digests.digestOf(dir)).rejects.toThrow('not a file')
    fs.writeFileSync(file, 'back')
    expect((await digests.digestOf(file)).sha256).toBe(sha('back'))
  })
})
