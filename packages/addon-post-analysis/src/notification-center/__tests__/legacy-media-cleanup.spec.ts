import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { removeLegacyNcMedia } from '../legacy-media-cleanup.js'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const quiet: IScopedLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => quiet,
  withTags: () => quiet,
}

describe('removeLegacyNcMedia', () => {
  it('removes each numeric bucket nc-artifacts subtree and nothing beside it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ncleg-'))
    dirs.push(root)
    await mkdir(join(root, '12', 'nc-artifacts', 'timelapse'), { recursive: true })
    await writeFile(join(root, '12', 'nc-artifacts', 'timelapse', 'a.mp4'), 'abcd')
    await writeFile(join(root, '12', 'nc-artifacts', 'b.jpg'), 'xy')
    await mkdir(join(root, '12', 'exports'), { recursive: true })
    await writeFile(join(root, '12', 'exports', 'keep.bin'), 'keep')
    await mkdir(join(root, 'gallery'), { recursive: true })
    await mkdir(join(root, 'gallery', 'nc-artifacts'), { recursive: true })
    await mkdir(join(root, '7'), { recursive: true })

    const report = await removeLegacyNcMedia(root, quiet)

    expect(report).toEqual({ cameras: 1, files: 2, bytes: 6 })
    expect(await readdir(join(root, '12'))).toEqual(['exports'])
    expect(await readdir(join(root, 'gallery'))).toEqual(['nc-artifacts'])
  })
})
