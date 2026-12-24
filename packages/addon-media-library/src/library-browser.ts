import type {
  MediaBrowsePage,
  MediaBrowseShelf,
  MediaItemPage,
  MediaItemSummary,
  MediaPerson,
  MediaSearchResults,
} from '@dominevo/types'
import { type BrowseRequest, type BrowseShelf, browseTitles } from './browse.js'
import { personImageKey } from './item-details.js'
import { type LanguageText, LanguageTexts } from './language-text.js'
import {
  type IndexedPerson,
  type IndexedTitle,
  type LibraryIndex,
  LibraryIndexCache,
} from './library-index.js'
import { searchLibraryIndex } from './library-search.js'
import { DEFAULT_PAGE_SIZE, imagePathOf, type LibraryStore } from './library-store.js'
import { type TitleWatchMap, UNWATCHED, WatchStates } from './watch-state.js'

/**
 * What one person may see of the library, with their own state and the text of their language.
 * Browse, its counts, its letters and search all start from one of these and from nothing else.
 */
export interface PersonView {
  readonly index: LibraryIndex
  readonly titles: readonly IndexedTitle[]
  readonly sees: (titleId: string) => boolean
  readonly watch: TitleWatchMap
  readonly text: LanguageText
}

export interface BrowseInput extends Omit<BrowseRequest, 'shelf'> {
  readonly shelf?: MediaBrowseShelf
  readonly language?: string
}

export interface WatchlistInput {
  readonly language?: string
  readonly limit?: number
  readonly offset?: number
}

/** Lists and search of the library for one caller, over the index held in memory. */
export class LibraryBrowser {
  private readonly indexes: LibraryIndexCache
  private readonly watch: WatchStates
  private readonly texts: LanguageTexts

  constructor(
    private readonly store: LibraryStore,
    now: () => number = Date.now,
  ) {
    const logger = store.logger
    this.indexes = new LibraryIndexCache(store.db, logger, now)
    this.watch = new WatchStates(store.db, (message) => {
      logger.warn(`dropped an unreadable progress row: ${message}`)
    })
    this.texts = new LanguageTexts(store.serverLanguage)
  }

  /**
   * THE rule of what `userId` may see, of the titles the library holds: every list, count and search
   * result is cut by it, with the index ({@link viewFor}) or without ({@link seenAmong}). A rule
   * about who sees what (an item hidden from a person today) belongs here and nowhere after it.
   */
  private async mayShow(userId: string): Promise<(titleId: string) => boolean> {
    const blocked = await this.store.blockedItemIds(userId)
    return (titleId) => !blocked.has(titleId)
  }

  /** Those of `ids` that `userId` may see, in that order, from the rows of those ids alone. */
  private async seenAmong(userId: string, ids: readonly string[]): Promise<readonly string[]> {
    const held = await this.store.titleIdsAmong(ids)
    const mayShow = await this.mayShow(userId)
    return ids.filter((id) => held.has(id) && mayShow(id))
  }

  /** The whole library as `userId` may see it: the index, cut by the rule. */
  async viewFor(userId: string, language: string | undefined): Promise<PersonView> {
    const index = await this.indexes.current()
    const mayShow = await this.mayShow(userId)
    return {
      index,
      titles: index.titles.filter((title) => mayShow(title.id)),
      sees: (titleId) => index.titleById.has(titleId) && mayShow(titleId),
      watch: await this.watch.of(userId, index),
      text: this.texts.of(index, language),
    }
  }

  private personOf(view: PersonView, person: IndexedPerson): MediaPerson {
    const photoTitleId = person.photoTitleIds.find((id) => view.sees(id))
    return {
      id: person.id,
      name: person.name,
      photoPath:
        photoTitleId === undefined ? null : imagePathOf(photoTitleId, personImageKey(person.id)),
    }
  }

  /**
   * Where the caller stands with every title, when the index is already in memory; `null` when it is
   * not, or their marks cannot be read. A list that only decorates its rows with it does without.
   */
  private async watchIfReady(userId: string): Promise<TitleWatchMap | null> {
    const index = this.indexes.ready()
    if (index === null) return null
    try {
      return await this.watch.of(userId, index)
    } catch (error) {
      this.store.logger.warn('a list is answered without its watched state', {
        tags: { reason: error instanceof Error ? error.message : String(error) },
      })
      return null
    }
  }

  /** The rows of these titles, each with where the caller stands with it, unless that is not known. */
  private async titleRows(
    watch: TitleWatchMap | null,
    ids: readonly string[],
    userId: string,
    language: string | undefined,
  ): Promise<readonly MediaItemSummary[]> {
    const rows = await this.store.summariesOf(ids, userId, language)
    if (watch === null) return rows
    return rows.map((row) => ({
      ...row,
      watchState: (watch.get(row.id) ?? UNWATCHED).state,
    }))
  }

  private async shelfOf(
    userId: string,
    shelf: MediaBrowseShelf | undefined,
  ): Promise<BrowseShelf | undefined> {
    if (shelf === undefined) return undefined
    return shelf === 'recent'
      ? { id: 'recent' }
      : { id: 'continue', watchedAt: await this.store.continueTitles(userId) }
  }

  async browse(userId: string, input: BrowseInput): Promise<MediaBrowsePage> {
    const view = await this.viewFor(userId, input.language)
    const outcome = browseTitles(view, {
      section: input.section,
      sort: input.sort,
      filters: input.filters,
      limit: input.limit,
      cursor: input.cursor,
      playable: input.playable,
      shelf: await this.shelfOf(userId, input.shelf),
    })
    const personId = input.filters?.personId
    const person = personId === undefined ? undefined : view.index.people.get(personId)
    return {
      items: await this.titleRows(view.watch, outcome.ids, userId, input.language),
      nextCursor: outcome.nextCursor,
      total: outcome.total,
      sectionTotal: outcome.sectionTotal,
      facets: outcome.facets,
      letters: outcome.letters,
      person:
        person === undefined || !person.titleIds.some((id) => view.sees(id))
          ? null
          : this.personOf(view, person),
    }
  }

  /**
   * What the caller put on their list and may still see, the latest added first. Read from the
   * list's own rows: it neither builds the index of the library nor fails with it.
   */
  async listWatchlist(userId: string, input: WatchlistInput): Promise<MediaItemPage> {
    const seen = await this.seenAmong(userId, await this.store.watchlistIds(userId))
    const start = input.offset ?? 0
    return {
      items: await this.titleRows(
        await this.watchIfReady(userId),
        seen.slice(start, start + (input.limit ?? DEFAULT_PAGE_SIZE)),
        userId,
        input.language,
      ),
      total: seen.length,
    }
  }

  /** Whether the caller may see this title: the same answer every list is cut from. */
  async sees(userId: string, titleId: string): Promise<boolean> {
    return (await this.seenAmong(userId, [titleId])).length > 0
  }

  async search(
    userId: string,
    query: string,
    limit: number | undefined,
    language: string | undefined,
  ): Promise<MediaSearchResults> {
    const view = await this.viewFor(userId, language)
    const found = searchLibraryIndex(view, query, limit)
    const titles = await this.store.summariesOf(
      found.titles.items.map((title) => title.id),
      userId,
      language,
    )
    const episodes = await this.store.summariesOf(
      found.episodes.items.map((episode) => episode.id),
      userId,
      language,
    )
    return {
      titles: { items: titles, total: found.titles.total },
      people: {
        items: found.people.items.map((match) => ({
          ...this.personOf(view, match.person),
          titleCount: match.titleCount,
        })),
        total: found.people.total,
      },
      episodes: {
        items: episodes.map((episode) => {
          const series =
            episode.seriesId === null ? undefined : view.index.titleById.get(episode.seriesId)
          return { ...episode, seriesTitle: series === undefined ? null : view.text.shown(series) }
        }),
        total: found.episodes.total,
      },
    }
  }
}
