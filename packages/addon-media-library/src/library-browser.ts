import type {
  MediaBrowsePage,
  MediaItemPage,
  MediaItemSummary,
  MediaPerson,
  MediaSearchResults,
} from '@dominevo/types'
import { type BrowseRequest, browseTitles } from './browse.js'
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

export interface BrowseInput extends BrowseRequest {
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
   * THE place that decides what `userId` may see: every list, count and search result is cut from
   * its answer. A rule about who sees what (an item hidden from a person today) belongs here and
   * nowhere after it.
   */
  async viewFor(userId: string, language: string | undefined): Promise<PersonView> {
    const index = await this.indexes.current()
    const blocked = await this.store.blockedItemIds(userId)
    const titles =
      blocked.size === 0 ? index.titles : index.titles.filter((title) => !blocked.has(title.id))
    return {
      index,
      titles,
      sees: (titleId) => index.titleById.has(titleId) && !blocked.has(titleId),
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

  /** The rows of these titles, each with the state the same view holds for the caller. */
  private async titleRows(
    view: PersonView,
    ids: readonly string[],
    userId: string,
    language: string | undefined,
  ): Promise<readonly MediaItemSummary[]> {
    const rows = await this.store.summariesOf(ids, userId, language)
    return rows.map((row) => ({
      ...row,
      watchState: (view.watch.get(row.id) ?? UNWATCHED).state,
    }))
  }

  async browse(userId: string, input: BrowseInput): Promise<MediaBrowsePage> {
    const view = await this.viewFor(userId, input.language)
    const outcome = browseTitles(view, {
      section: input.section,
      sort: input.sort,
      filters: input.filters,
      limit: input.limit,
      cursor: input.cursor,
    })
    const personId = input.filters?.personId
    const person = personId === undefined ? undefined : view.index.people.get(personId)
    return {
      items: await this.titleRows(view, outcome.ids, userId, input.language),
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

  /** What the caller put on their list and may still see, the latest added first. */
  async listWatchlist(userId: string, input: WatchlistInput): Promise<MediaItemPage> {
    const view = await this.viewFor(userId, input.language)
    const seen = (await this.store.watchlistIds(userId)).filter((id) => view.sees(id))
    const start = input.offset ?? 0
    return {
      items: await this.titleRows(
        view,
        seen.slice(start, start + (input.limit ?? DEFAULT_PAGE_SIZE)),
        userId,
        input.language,
      ),
      total: seen.length,
    }
  }

  /** Whether the caller may see this title: the same answer every list is cut from. */
  async sees(userId: string, titleId: string): Promise<boolean> {
    return (await this.viewFor(userId, undefined)).sees(titleId)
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
