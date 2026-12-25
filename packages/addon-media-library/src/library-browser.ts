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
  type IndexedChild,
  type IndexedPerson,
  type IndexedTitle,
  type LibraryIndex,
  LibraryIndexCache,
} from './library-index.js'
import { searchLibraryIndex } from './library-search.js'
import { DEFAULT_PAGE_SIZE, imagePathOf, type LibraryStore } from './library-store.js'
import { maySee, type PersonRule } from './visibility.js'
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

function titlesSeen(index: LibraryIndex, rule: PersonRule): readonly IndexedTitle[] {
  return index.titles.filter((title) =>
    maySee(rule, { id: title.id, parentId: null, age: title.age }),
  )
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
    this.indexes = new LibraryIndexCache(store.db, logger, store.ageOf, now)
    this.watch = new WatchStates(store.db, (message) => {
      logger.warn(`dropped an unreadable progress row: ${message}`)
    })
    this.texts = new LanguageTexts(store.serverLanguage)
  }

  /** Those of `ids` that `userId` may see, in that order, from the rows of those ids alone. */
  private async seenAmong(userId: string, ids: readonly string[]): Promise<readonly string[]> {
    const seen = await this.store.titlesSeenAmong(userId, ids)
    return ids.filter((id) => seen.has(id))
  }

  /** Every title the library holds, whoever asks: for the administrator's counts only. */
  async allTitles(): Promise<readonly IndexedTitle[]> {
    return (await this.indexes.current()).titles
  }

  /** The titles `userId` may see: the index, cut by {@link maySee}. */
  async titlesFor(userId: string): Promise<readonly IndexedTitle[]> {
    return titlesSeen(await this.indexes.current(), await this.store.ruleFor(userId))
  }

  /**
   * Which episodes `userId` may see. Their own ratings are read only for a person with a limit: no
   * list needs them, and the index would hold the credits of every episode for them.
   */
  private async episodesFor(
    userId: string,
    index: LibraryIndex,
  ): Promise<(child: IndexedChild) => boolean> {
    const rule = await this.store.ruleFor(userId)
    const own = rule.maxAge === null ? null : await this.indexes.ownChildAges(index)
    return (child) => {
      // An episode whose series is not in the library leads nowhere: it is not found by anyone.
      const series = index.titleById.get(child.parentId)
      if (series === undefined) return false
      const age = own?.get(child.id) ?? series.age
      return maySee(rule, { id: child.id, parentId: child.parentId, age })
    }
  }

  /** The whole library as `userId` may see it. */
  async viewFor(userId: string, language: string | undefined): Promise<PersonView> {
    const index = await this.indexes.current()
    const titles = titlesSeen(index, await this.store.ruleFor(userId))
    const seen = new Set(titles.map((title) => title.id))
    return {
      index,
      titles,
      sees: (titleId) => seen.has(titleId),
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
    const seesEpisode = await this.episodesFor(userId, view.index)
    const found = searchLibraryIndex({ ...view, seesEpisode }, query, limit)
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
            episode.seriesId === null || !view.sees(episode.seriesId)
              ? undefined
              : view.index.titleById.get(episode.seriesId)
          return { ...episode, seriesTitle: series === undefined ? null : view.text.shown(series) }
        }),
        total: found.episodes.total,
      },
    }
  }
}
