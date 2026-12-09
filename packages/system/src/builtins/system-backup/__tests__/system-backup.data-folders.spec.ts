import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { AddonDataFolderDeclarer, IScopedLogger } from '@dominevo/types'
import * as tar from 'tar'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SystemBackupService, UnknownDataFolderError } from '../system-backup.service.js'

const noopLogger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => noopLogger,
  withTags: () => noopLogger,
}

async function archivePaths(archivePath: string): Promise<string[]> {
  const out: string[] = []
  await tar.list({
    file: archivePath,
    onReadEntry: (entry) => {
      out.push(entry.path.replace(/^\.\//, '').replace(/\/+$/, ''))
    },
  })
  return out
}

describe('addon data folders — backup policy from the manifest', () => {
  let tmpRoot: string
  let dataDir: string
  let declared: AddonDataFolderDeclarer[]
  let service: SystemBackupService

  const put = (rel: string, body = 'x'.repeat(100)): void => {
    const abs = path.join(dataDir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, body)
  }

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dominevo-datafolders-'))
    dataDir = path.join(tmpRoot, 'data')
    put('addons-data/media-library/state.json')
    put('addons-data/media-library/trickplay/a.jpg')
    put('addons-data/media-library/thumb-cache/b.jpg')
    put('addons-data/media-library/keep/c.json')
    put('addons-data/other/trickplay/mine.jpg')
    put('addons-data/other/state.json')
    declared = [
      {
        addonId: 'media-library',
        folders: [
          { path: 'trickplay', policy: 'never', label: 'Trickplay' },
          { path: 'thumb-cache', policy: 'optional', label: 'Thumbnail cache' },
          { path: 'keep', policy: 'always', label: 'Kept' },
        ],
      },
    ]
    service = new SystemBackupService(dataDir, noopLogger, {
      dataFolders: () => declared,
      statCacheTtlMs: 0,
    })
  })

  afterEach(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

  it('a never folder is out of the walk and the tar filter; always and undeclared stay', async () => {
    const result = await service.createArchive({
      archivePath: path.join(tmpRoot, 'a.tar.gz'),
      locations: ['addons-data'],
    })
    const tarred = await archivePaths(result.archivePath)
    const walked = result.manifest.entries.map((e) => e.path)
    for (const list of [tarred, walked]) {
      expect(list.some((p) => p.startsWith('addons-data/media-library/trickplay'))).toBe(false)
      expect(list).toContain('addons-data/media-library/keep/c.json')
      expect(list).toContain('addons-data/media-library/state.json')
    }
  })

  it('an optional folder is excluded by default and carried when the trigger names it', async () => {
    const without = await service.createArchive({
      archivePath: path.join(tmpRoot, 'no.tar.gz'),
      locations: ['addons-data'],
    })
    expect((await archivePaths(without.archivePath)).some((p) => p.includes('thumb-cache'))).toBe(
      false,
    )
    const withIt = await service.createArchive({
      archivePath: path.join(tmpRoot, 'yes.tar.gz'),
      locations: ['addons-data'],
      dataFolders: ['addons-data/media-library/thumb-cache'],
    })
    expect(await archivePaths(withIt.archivePath)).toContain(
      'addons-data/media-library/thumb-cache/b.jpg',
    )
    expect(withIt.manifest.entries.map((e) => e.path)).toContain(
      'addons-data/media-library/thumb-cache/b.jpg',
    )
    // naming it never un-excludes a never folder
    expect(
      (await archivePaths(withIt.archivePath)).some((p) => p.includes('media-library/trickplay')),
    ).toBe(false)
  })

  it('refuses a data folder no addon declared optional', async () => {
    for (const id of ['addons-data/media-library/trickplay', 'addons-data/other/state.json']) {
      await expect(
        service.createArchive({
          archivePath: path.join(tmpRoot, 'bad.tar.gz'),
          locations: ['addons-data'],
          dataFolders: [id],
        }),
      ).rejects.toBeInstanceOf(UnknownDataFolderError)
    }
  })

  it('statLocations skips never and optional folders, and lists the optional as an extra', async () => {
    const [stat] = await service.statLocations(['addons-data'])
    // state.json + keep/c.json + other/state.json + other/trickplay/mine.jpg
    expect(stat?.fileCount).toBe(4)
    expect(stat?.optionalFolders).toEqual([
      {
        id: 'addons-data/media-library/thumb-cache',
        addonId: 'media-library',
        label: 'Thumbnail cache',
        sizeBytes: 100,
        fileCount: 1,
        present: true,
      },
    ])
    const [ticked] = await service.statLocations(
      ['addons-data'],
      ['addons-data/media-library/thumb-cache'],
    )
    expect(ticked?.fileCount).toBe(5)
  })

  it('one addon cannot exclude another addon folder', async () => {
    const result = await service.createArchive({
      archivePath: path.join(tmpRoot, 'x.tar.gz'),
      locations: ['addons-data'],
    })
    // `other` has its own trickplay/: media-library declaring `trickplay` never touches it
    expect(await archivePaths(result.archivePath)).toContain('addons-data/other/trickplay/mine.jpg')
    declared = [
      {
        addonId: 'media-library',
        folders: [{ path: '../other/state.json', policy: 'never', label: 'evil' }],
      },
    ]
    const evil = await service.createArchive({
      archivePath: path.join(tmpRoot, 'evil.tar.gz'),
      locations: ['addons-data'],
    })
    expect(await archivePaths(evil.archivePath)).toContain('addons-data/other/state.json')
  })

  it('does not touch the hand-written excludes', async () => {
    put('addons-data/recorder/exports/clip.mp4')
    const result = await service.createArchive({
      archivePath: path.join(tmpRoot, 'h.tar.gz'),
      locations: ['addons-data'],
    })
    expect(
      (await archivePaths(result.archivePath)).some((p) => p.includes('recorder/exports')),
    ).toBe(false)
  })
})
