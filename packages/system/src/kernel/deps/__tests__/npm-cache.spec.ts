/**
 * The node's own npm cache (`<data root>/.npm-cache`) and its bounded cleanup.
 *
 * Before this, no npm child was told where its cache is, so each one used
 * npm's default: the runtime user's home. In a container that is the writable
 * layer, where it grew without bound and no storage page showed it; on a
 * desktop or a developer machine it is the person's own cache, which this
 * product must never empty.
 *
 * What is pinned here:
 *  - every npm child is pointed at the node's own directory, whatever the
 *    inherited environment says;
 *  - after a successful install the download store is emptied once when it is
 *    over the limit, and only the download store;
 *  - nothing outside the node's data root is ever deleted;
 *  - never while another npm child of this node runs (this process or another);
 *  - the install that triggered it is neither delayed nor failed.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_BACKUP_LOCATIONS } from '../../../builtins/system-backup/system-backup.service.js'
import {
  NPM_CACHE_DIR_NAME,
  NPM_CACHE_LIMIT_BYTES,
  __npmCacheCleanupSettled,
  cleanNpmDownloadStore,
  measureDirBytes,
  resolveNodeNpmCacheDir,
  trackNpmChild,
  withNodeNpmCache,
} from '../npm-cache.js'
import { buildNpmChildEnv } from '../npm-command.js'

const LIMIT = 1000

function makeLogger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

/** A cache directory laid out the way npm lays it out, `bytes` in the download store. */
function seedCache(cacheDir: string, bytes: number): void {
  const content = path.join(cacheDir, '_cacache', 'content-v2', 'sha512', 'ab')
  fs.mkdirSync(content, { recursive: true })
  fs.writeFileSync(path.join(content, 'blob'), Buffer.alloc(bytes, 1))
  fs.mkdirSync(path.join(cacheDir, '_cacache', 'index-v5'), { recursive: true })
  fs.mkdirSync(path.join(cacheDir, '_npx', 'abc'), { recursive: true })
  fs.writeFileSync(path.join(cacheDir, '_npx', 'abc', 'package.json'), '{}')
  fs.mkdirSync(path.join(cacheDir, '_logs'), { recursive: true })
  fs.writeFileSync(path.join(cacheDir, '_logs', 'debug.log'), 'log')
}

function storeBlob(cacheDir: string): string {
  return path.join(cacheDir, '_cacache', 'content-v2', 'sha512', 'ab', 'blob')
}

interface Deferred {
  readonly promise: Promise<void>
  readonly resolve: () => void
}

function deferred(): Deferred {
  let release: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, resolve: () => release() }
}

describe('the node npm cache', () => {
  let root: string
  let dataRoot: string
  let cacheDir: string
  let personalCache: string
  let logger: IScopedLogger

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'npm-cache-spec-')))
    dataRoot = path.join(root, 'data')
    cacheDir = path.join(dataRoot, NPM_CACHE_DIR_NAME)
    personalCache = path.join(root, 'home', '.npm')
    fs.mkdirSync(dataRoot, { recursive: true })
    logger = makeLogger()
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  function ctx(args: readonly string[]) {
    return { args, logger, cacheDir, dataRoot, limitBytes: LIMIT }
  }

  describe('where the cache is', () => {
    it('is one gigabyte and lives directly under the data root', () => {
      expect(NPM_CACHE_LIMIT_BYTES).toBe(1024 ** 3)
      expect(resolveNodeNpmCacheDir({ DOMINEVO_DATA: dataRoot })).toBe(cacheDir)
    })

    it('treats an empty data-root variable as unset, not as the working directory', () => {
      expect(resolveNodeNpmCacheDir({ DOMINEVO_DATA: '', DOMINEVO_DATA_DIR: dataRoot })).toBe(
        cacheDir,
      )
      expect(resolveNodeNpmCacheDir({ DOMINEVO_DATA: '' })).toBe(
        path.resolve('dominevo-data', NPM_CACHE_DIR_NAME),
      )
    })

    it('points every npm child at the node directory, over what the environment inherited', () => {
      const env = withNodeNpmCache({
        HOME: path.join(root, 'home'),
        DOMINEVO_DATA: dataRoot,
        NPM_CONFIG_CACHE: personalCache,
        npm_config_registry: 'r',
      })

      expect(env['npm_config_cache']).toBe(cacheDir)
      // npm reads these names case-insensitively: a second spelling left in
      // place could win.
      expect(env['NPM_CONFIG_CACHE']).toBeUndefined()
      expect(env['npm_config_registry']).toBe('r')
    })

    it('is applied by the one environment builder every npm child goes through', () => {
      const env = buildNpmChildEnv(
        { PATH: '/usr/bin', DOMINEVO_DATA: dataRoot, npm_config_cache: personalCache },
        '/opt/node/bin/node',
      )

      expect(env['npm_config_cache']).toBe(cacheDir)
    })

    it('is outside everything a system backup archives', () => {
      // An archive holds the listed locations and nothing else under the data root.
      const locations: readonly string[] = DEFAULT_BACKUP_LOCATIONS
      const name: string = NPM_CACHE_DIR_NAME
      const covered = locations.filter(
        (location) => name === location || name.startsWith(`${location}/`),
      )
      expect(covered).toEqual([])
    })
  })

  describe('measuring', () => {
    it('sums the files of a tree', async () => {
      seedCache(cacheDir, 5000)
      expect(await measureDirBytes(path.join(cacheDir, '_cacache'))).toBe(5000)
    })

    it('answers zero for a directory that does not exist', async () => {
      expect(await measureDirBytes(path.join(cacheDir, '_cacache'))).toBe(0)
    })

    it('answers null, never zero, when the size cannot be read', async () => {
      const file = path.join(root, 'not-a-dir')
      fs.writeFileSync(file, 'x')
      expect(await measureDirBytes(file)).toBeNull()
    })
  })

  describe('after a successful install', () => {
    it('empties the download store when it is over the limit, and only that', async () => {
      seedCache(cacheDir, 5000)
      seedCache(personalCache, 5000)

      const result = await trackNpmChild(ctx(['install', '--omit=dev']), async () => 'installed')
      await __npmCacheCleanupSettled(cacheDir)

      expect(result).toBe('installed')
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(false)
      expect(fs.existsSync(path.join(cacheDir, '_npx', 'abc', 'package.json'))).toBe(true)
      expect(fs.existsSync(path.join(cacheDir, '_logs', 'debug.log'))).toBe(true)
      // No renamed copy is left behind.
      expect(fs.readdirSync(cacheDir).filter((n) => n.startsWith('_cacache'))).toEqual([])
      // The person's own cache is not this node's: untouched.
      expect(fs.existsSync(storeBlob(personalCache))).toBe(true)
    })

    it('says once what it freed and why', async () => {
      seedCache(cacheDir, 5000)

      await trackNpmChild(ctx(['install']), async () => undefined)
      await __npmCacheCleanupSettled(cacheDir)

      expect(logger.info).toHaveBeenCalledTimes(1)
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('npm cache emptied'),
        expect.objectContaining({
          meta: expect.objectContaining({
            beforeBytes: 5000,
            afterBytes: 0,
            limitBytes: LIMIT,
            reason: 'over the limit after npm install',
          }),
        }),
      )
      expect(logger.warn).not.toHaveBeenCalled()
    })

    it('leaves a store under the limit alone', async () => {
      seedCache(cacheDir, 500)

      await trackNpmChild(ctx(['install']), async () => undefined)
      await __npmCacheCleanupSettled(cacheDir)

      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
      expect(logger.info).not.toHaveBeenCalled()
    })

    it('does nothing after an install that failed, and the failure is the caller’s', async () => {
      seedCache(cacheDir, 5000)

      await expect(
        trackNpmChild(ctx(['install']), async () => {
          throw new Error('npm exited 1')
        }),
      ).rejects.toThrow('npm exited 1')
      await __npmCacheCleanupSettled(cacheDir)

      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
    })

    it('does nothing after a command that installs nothing', async () => {
      seedCache(cacheDir, 5000)

      await trackNpmChild(ctx(['view', 'x@latest', 'version']), async () => undefined)
      await __npmCacheCleanupSettled(cacheDir)

      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
    })

    it('removes a renamed copy an interrupted cleanup left behind', async () => {
      seedCache(cacheDir, 500)
      const leftover = path.join(cacheDir, '_cacache.evict-123-456')
      fs.mkdirSync(leftover, { recursive: true })
      fs.writeFileSync(path.join(leftover, 'blob'), Buffer.alloc(9000, 1))

      await trackNpmChild(ctx(['install']), async () => undefined)
      await __npmCacheCleanupSettled(cacheDir)

      expect(fs.existsSync(leftover)).toBe(false)
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
    })
  })

  describe('never while another npm child of this node runs', () => {
    it('waits for a child of this process, then runs once', async () => {
      seedCache(cacheDir, 5000)
      const other = deferred()
      const running = trackNpmChild(ctx(['rebuild']), () => other.promise)

      await trackNpmChild(ctx(['install']), async () => undefined)
      await __npmCacheCleanupSettled(cacheDir)
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)

      other.resolve()
      await running
      await __npmCacheCleanupSettled(cacheDir)
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(false)
      expect(logger.info).toHaveBeenCalledTimes(1)
    })

    it('marks its own child on disk while it runs, for the other processes of the node', async () => {
      const gate = deferred()
      const running = trackNpmChild(ctx(['view']), () => gate.promise)
      await vi.waitFor(() => {
        expect(fs.readdirSync(path.join(cacheDir, '.in-flight'))).toHaveLength(1)
      })
      const [marker] = fs.readdirSync(path.join(cacheDir, '.in-flight'))
      expect(marker?.startsWith(`${process.pid}-`)).toBe(true)

      gate.resolve()
      await running
      expect(fs.readdirSync(path.join(cacheDir, '.in-flight'))).toEqual([])
    })

    it('holds off while another live process of the node has a child in flight', async () => {
      seedCache(cacheDir, 5000)
      fs.mkdirSync(path.join(cacheDir, '.in-flight'), { recursive: true })
      // The parent of the test worker: alive, and not this process.
      fs.writeFileSync(path.join(cacheDir, '.in-flight', `${process.ppid}-1`), '')

      await trackNpmChild(ctx(['install']), async () => undefined)
      await __npmCacheCleanupSettled(cacheDir)

      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('npm cache not emptied'),
        expect.objectContaining({ meta: expect.objectContaining({ outcome: 'busy' }) }),
      )
    })

    it('stops believing a mark after six hours, even when its process id is alive', async () => {
      // Process ids are reused: a mark left by a crash can name a live stranger.
      seedCache(cacheDir, 5000)
      const marker = path.join(cacheDir, '.in-flight', `${process.ppid}-1`)
      fs.mkdirSync(path.dirname(marker), { recursive: true })
      fs.writeFileSync(marker, '')
      const sevenHoursAgo = new Date(Date.now() - 7 * 60 * 60 * 1000)
      fs.utimesSync(marker, sevenHoursAgo, sevenHoursAgo)

      await trackNpmChild(ctx(['install']), async () => undefined)
      await __npmCacheCleanupSettled(cacheDir)

      expect(fs.existsSync(storeBlob(cacheDir))).toBe(false)
      expect(fs.existsSync(marker)).toBe(false)
    })

    it('looks again right before the rename: a child that started while it measured stops it', async () => {
      seedCache(cacheDir, 5000)
      let started = false

      const result = await cleanNpmDownloadStore({
        cacheDir,
        dataRoot,
        limitBytes: LIMIT,
        logger,
        reason: 'spec',
        isBusy: () => started,
        measure: async (dir) => {
          const bytes = await measureDirBytes(dir)
          started = true
          return bytes
        },
      })

      expect(result).toEqual({ outcome: 'busy', beforeBytes: 5000, afterBytes: 5000 })
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
    })

    it('reads the marks on disk first and its own count last', async () => {
      // The count is read after the await: a child of this process that started
      // while the directory was being read is still seen.
      seedCache(cacheDir, 5000)
      const dead = path.join(cacheDir, '.in-flight', '999999999-1')
      fs.mkdirSync(path.dirname(dead), { recursive: true })
      fs.writeFileSync(dead, '')
      const marksLeftWhenCounted: boolean[] = []

      await cleanNpmDownloadStore({
        cacheDir,
        dataRoot,
        limitBytes: LIMIT,
        logger,
        reason: 'spec',
        isBusy: () => {
          marksLeftWhenCounted.push(fs.existsSync(dead))
          return false
        },
      })

      expect(marksLeftWhenCounted).toEqual([false, false])
    })

    it('warns when its child cannot be marked on disk, and still runs it', async () => {
      // `.in-flight` is a file: the marker cannot be written.
      fs.mkdirSync(cacheDir, { recursive: true })
      fs.writeFileSync(path.join(cacheDir, '.in-flight'), '')

      const result = await trackNpmChild(ctx(['view']), async () => 'ran')

      expect(result).toBe('ran')
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('npm child not marked in flight'),
        expect.objectContaining({ meta: expect.objectContaining({ cacheDir }) }),
      )
    })

    it('ignores and removes the mark of a process that is gone', async () => {
      seedCache(cacheDir, 5000)
      const marker = path.join(cacheDir, '.in-flight', '999999999-1')
      fs.mkdirSync(path.dirname(marker), { recursive: true })
      fs.writeFileSync(marker, '')

      await trackNpmChild(ctx(['install']), async () => undefined)
      await __npmCacheCleanupSettled(cacheDir)

      expect(fs.existsSync(storeBlob(cacheDir))).toBe(false)
      expect(fs.existsSync(marker)).toBe(false)
    })
  })

  describe('never at the cost of the install', () => {
    it('returns the install before the cleanup has finished', async () => {
      seedCache(cacheDir, 5000)
      const hold = deferred()
      const renameStore = vi.fn(async (from: string, to: string) => {
        await hold.promise
        await fs.promises.rename(from, to)
      })

      const result = await trackNpmChild({ ...ctx(['install']), renameStore }, async () => 'done')

      expect(result).toBe('done')
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
      hold.resolve()
      await __npmCacheCleanupSettled(cacheDir)
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(false)
    })

    it('warns when the cleanup fails; the install still succeeded and nothing is half-deleted', async () => {
      seedCache(cacheDir, 5000)
      const renameStore = vi.fn(async () => {
        throw new Error('EBUSY: resource busy or locked')
      })

      const result = await trackNpmChild({ ...ctx(['install']), renameStore }, async () => 'done')
      await __npmCacheCleanupSettled(cacheDir)

      expect(result).toBe('done')
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('npm cache cleanup failed'),
        expect.objectContaining({
          meta: expect.objectContaining({ error: expect.stringContaining('EBUSY') }),
        }),
      )
    })

    it('survives a logger that throws: a detached cleanup never rejects', async () => {
      seedCache(cacheDir, 5000)
      const throwing: IScopedLogger = {
        ...makeLogger(),
        info: () => {
          throw new Error('logger gone')
        },
        warn: () => {
          throw new Error('logger gone')
        },
      }

      const result = await trackNpmChild(
        { ...ctx(['install']), logger: throwing },
        async () => 'done',
      )

      expect(result).toBe('done')
      await expect(__npmCacheCleanupSettled(cacheDir)).resolves.toBeUndefined()
    })

    it('deletes nothing when the size cannot be read', async () => {
      seedCache(cacheDir, 5000)

      const result = await cleanNpmDownloadStore({
        cacheDir,
        dataRoot,
        limitBytes: LIMIT,
        logger,
        reason: 'spec',
        isBusy: () => false,
        measure: async () => null,
      })

      expect(result.outcome).toBe('unreadable')
      expect(fs.existsSync(storeBlob(cacheDir))).toBe(true)
      expect(logger.warn).toHaveBeenCalledTimes(1)
    })
  })

  describe('never outside the node’s data root', () => {
    it('refuses a cache that is not under the data root, whatever its size', async () => {
      seedCache(personalCache, 5000)

      const result = await cleanNpmDownloadStore({
        cacheDir: personalCache,
        dataRoot,
        limitBytes: LIMIT,
        logger,
        reason: 'spec',
        isBusy: () => false,
      })

      expect(result.outcome).toBe('refused')
      expect(fs.existsSync(storeBlob(personalCache))).toBe(true)
    })

    it('refuses a cache of the same name that belongs to another data root', async () => {
      const foreign = path.join(root, 'other-node', NPM_CACHE_DIR_NAME)
      seedCache(foreign, 5000)

      const result = await cleanNpmDownloadStore({
        cacheDir: foreign,
        dataRoot,
        limitBytes: LIMIT,
        logger,
        reason: 'spec',
        isBusy: () => false,
      })

      expect(result.outcome).toBe('refused')
      expect(fs.existsSync(storeBlob(foreign))).toBe(true)
    })

    it('refuses a node cache directory that is a link to somewhere else', async () => {
      // Same name on the far side, so only where it really is can refuse it.
      const foreign = path.join(root, 'other-node', NPM_CACHE_DIR_NAME)
      seedCache(foreign, 5000)
      fs.symlinkSync(foreign, cacheDir, 'dir')

      const result = await cleanNpmDownloadStore({
        cacheDir,
        dataRoot,
        limitBytes: LIMIT,
        logger,
        reason: 'spec',
        isBusy: () => false,
      })

      expect(result.outcome).toBe('refused')
      expect(fs.existsSync(storeBlob(foreign))).toBe(true)
    })

    it('refuses a download store that is a link to somewhere else', async () => {
      seedCache(personalCache, 5000)
      fs.mkdirSync(cacheDir, { recursive: true })
      fs.symlinkSync(path.join(personalCache, '_cacache'), path.join(cacheDir, '_cacache'), 'dir')

      const result = await cleanNpmDownloadStore({
        cacheDir,
        dataRoot,
        limitBytes: LIMIT,
        logger,
        reason: 'spec',
        isBusy: () => false,
      })

      expect(result.outcome).toBe('refused')
      expect(fs.existsSync(storeBlob(personalCache))).toBe(true)
    })
  })
})
