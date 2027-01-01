import { createHash } from 'node:crypto'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type ExternalSubtitle, type IScopedLogger, toWebVtt } from '@dominevo/types'
import type { OnlineSubtitleSource, SubtitleLookup } from './library-store.js'
import { subtitlePathOf } from './library-store.js'
import {
  hashFile,
  OpenSubtitlesError,
  type OpenSubtitlesAccountState,
  type OpenSubtitlesClient,
  type OpenSubtitlesQuota,
  type SubtitleSearchResult,
} from './opensubtitles.js'
import { discoverSubtitles, type SubtitleSidecar } from './subtitle-sidecars.js'

/** The stand-in video name the one sidecar lister matches fetched files against. */
const BASE = 'item'
const LANGUAGE_CODE = /^[a-z]{2,3}$/i

/** The folder name one item's online subtitles live under, inside the store's dir. */
export function onlineSubtitleFolderName(itemId: string): string {
  return createHash('sha1').update(itemId).digest('hex').slice(0, 16)
}

/**
 * Subtitles fetched online, kept under the addon's data dir (the media folder may be read-only, and the
 * operator's library is not ours to write). The files are listed by `discoverSubtitles`, the same lister
 * that reads the folder next to the video, so the subtitle plane serves them like any sidecar.
 */
export class OnlineSubtitleStore implements OnlineSubtitleSource {
  constructor(readonly dir: string) {}

  private folderOf(itemId: string): string {
    return join(this.dir, onlineSubtitleFolderName(itemId))
  }

  async list(itemId: string): Promise<readonly SubtitleSidecar[]> {
    const folder = this.folderOf(itemId)
    let names: string[]
    try {
      names = await readdir(folder)
    } catch {
      return []
    }
    return discoverSubtitles(
      join(folder, `${BASE}.mkv`),
      new Map(names.map((name) => [name.toLowerCase(), name])),
    )
  }

  /** Keep `content` (SubRip) for `itemId`; the file name carries the language and the provider file id. */
  async save(
    itemId: string,
    input: { readonly fileId: number; readonly language: string | null; readonly content: string },
  ): Promise<SubtitleSidecar> {
    const folder = this.folderOf(itemId)
    await mkdir(folder, { recursive: true })
    const language =
      input.language !== null && LANGUAGE_CODE.test(input.language)
        ? `.${input.language.toLowerCase()}`
        : ''
    const name = `${BASE}${language}.os${input.fileId}.srt`
    await writeFile(join(folder, name), input.content, 'utf8')
    const saved = (await this.list(itemId)).find(
      (sidecar) => sidecar.filePath === join(folder, name),
    )
    if (saved === undefined) throw new Error('a saved subtitle is not listed')
    return saved
  }
}

export interface SubtitleServiceDeps {
  /** What is searched for an item, as this person may see it; `null` is the system itself. */
  readonly lookup: (userId: string | null, itemId: string) => Promise<SubtitleLookup | null>
  readonly client: OpenSubtitlesClient
  readonly store: OnlineSubtitleStore
  /** Whether this build carries the application's key. */
  readonly configured: boolean
  readonly logger: IScopedLogger
  readonly hash?: (path: string) => Promise<string | null>
}

export interface SubtitleService {
  search(
    userId: string | null,
    itemId: string,
    language: string,
  ): Promise<readonly SubtitleSearchResult[]>
  fetch(
    userId: string | null,
    itemId: string,
    fileId: number,
    language?: string,
  ): Promise<ExternalSubtitle>
  quota(): Promise<{
    readonly configured: boolean
    readonly account: OpenSubtitlesAccountState
    readonly remaining: number | null
    readonly resetAt: number | null
  }>
}

export function createSubtitleService(deps: SubtitleServiceDeps): SubtitleService {
  const hash = deps.hash ?? hashFile
  const known = async (userId: string | null, itemId: string): Promise<SubtitleLookup> => {
    const found = await deps.lookup(userId, itemId)
    if (found === null) {
      deps.logger.info('subtitle search refused: unknown item', {
        tags: { itemId },
        meta: { reason: 'unknown-item' },
      })
      throw new OpenSubtitlesError('not-found', 'unknown item')
    }
    return found
  }
  const asQuota = (quota: OpenSubtitlesQuota | null) => ({
    remaining: quota?.remaining ?? null,
    resetAt: quota?.resetAt ?? null,
  })

  return {
    async search(userId, itemId, language) {
      const item = await known(userId, itemId)
      const moviehash = item.filePath === null ? null : await hash(item.filePath)
      try {
        const results = await deps.client.search({ ...item, language, moviehash })
        deps.logger.info('subtitle search answered', {
          tags: { itemId },
          meta: { language, results: results.length, hashed: moviehash !== null },
        })
        return results
      } catch (error) {
        deps.logger.warn('subtitle search refused', {
          tags: { itemId },
          meta: { reason: error instanceof OpenSubtitlesError ? error.code : 'unexpected' },
        })
        throw error
      }
    },

    async fetch(userId, itemId, fileId, language) {
      const item = await known(userId, itemId)
      // Nothing is spent on an item no player can play: the check is before the download.
      if (item.filePath === null) {
        deps.logger.info('subtitle fetch refused: the item has no file', {
          tags: { itemId },
          meta: { reason: 'no-file' },
        })
        throw new OpenSubtitlesError('not-found', 'the item has no file')
      }
      try {
        const { content } = await deps.client.download(fileId)
        // A file with no readable cue is dropped, not kept as a track nobody can show.
        if (
          toWebVtt(content, 'srt')
            .split('\n')
            .every((line) => !line.includes('-->'))
        ) {
          deps.logger.warn('subtitle fetch dropped: no readable cue in the file', {
            tags: { itemId },
            meta: { reason: 'no-cues', fileId },
          })
          throw new OpenSubtitlesError('not-found', 'the downloaded file holds no readable cue')
        }
        const saved = await deps.store.save(itemId, { fileId, language: language ?? null, content })
        deps.logger.info('subtitle fetched', {
          tags: { itemId },
          meta: { fileId, sidecar: saved.id, remaining: deps.client.quota()?.remaining ?? null },
        })
        return {
          id: saved.id,
          language: saved.language,
          forced: saved.forced,
          format: saved.format,
          label: saved.label,
          path: subtitlePathOf(itemId, saved.id),
        }
      } catch (error) {
        if (error instanceof OpenSubtitlesError) {
          deps.logger.warn('subtitle fetch refused', {
            tags: { itemId },
            meta: { reason: error.code, fileId },
          })
          throw error
        }
        // Past the download a unit of the day's quota is spent: the failure is named, never rethrown bare.
        deps.logger.error('subtitle fetch failed after the download', {
          tags: { itemId },
          meta: { reason: 'save-failed', fileId },
        })
        throw new OpenSubtitlesError('save-failed', 'the downloaded subtitle could not be kept')
      }
    },

    async quota() {
      // The state first: it forgets an allowance heard under another account.
      const account = await deps.client.accountState()
      return { configured: deps.configured, account, ...asQuota(deps.client.quota()) }
    },
  }
}
