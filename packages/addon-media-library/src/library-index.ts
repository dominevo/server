import type { IScopedLogger, MediaAgeStep, MediaItemKind } from '@dominevo/types'
import { type LibraryDb, parseRows, walkByKey } from './db.js'
import { isPersonPhotoUrl, type StoredPerson } from './item-details.js'
import type { TranslationMap } from './metadata.js'
import { foldTitle } from './naming.js'
import { ITEMS, ItemRowSchema } from './rows.js'
import type { AgeOf } from './title-age.js'

/**
 * The library as browse and search read it: one slim entry per item, held in the addon's memory.
 * It is built once from the items collection, by bounded pages, and thrown away the moment the
 * collection is written (`db.versions`): every writer of items goes through the one database door,
 * so none can leave it stale. No overview, no picture, and of a file only whether there is one:
 * what a list filters, orders and matches on, nothing a row shows beyond its title.
 */

const TITLE_COLUMNS = [
  'kind',
  'title',
  'titleFold',
  'year',
  'translations',
  'details',
  'addedAt',
  'recentAt',
  'filePath',
] as const

const CHILD_COLUMNS = [
  'kind',
  'parentId',
  'title',
  'titleFold',
  'seasonNumber',
  'episodeNumber',
  'translations',
  'filePath',
] as const

const TitleRowSchema = ItemRowSchema.pick({
  id: true,
  kind: true,
  title: true,
  titleFold: true,
  year: true,
  translations: true,
  details: true,
  addedAt: true,
  recentAt: true,
  filePath: true,
})

const ChildRowSchema = ItemRowSchema.pick({
  id: true,
  kind: true,
  parentId: true,
  title: true,
  titleFold: true,
  seasonNumber: true,
  episodeNumber: true,
  translations: true,
  filePath: true,
})

/** An episode's own rating, read apart from the index: its row carries the whole credits with it. */
const ChildAgeRowSchema = ItemRowSchema.pick({ id: true, details: true })

/** A title in other languages, by language key. */
export type TranslatedTitles = Readonly<Record<string, string>>

/** A series, movie, album or loose video. */
export interface IndexedTitle {
  readonly id: string
  readonly kind: MediaItemKind
  readonly title: string
  readonly fold: string
  readonly titles: TranslatedTitles
  readonly year: number | null
  /** The age its rating says; `null` when it has none that is known. */
  readonly age: MediaAgeStep | null
  /** The later of when it was added and when its newest episode was. */
  readonly addedAt: number
  /** Genre names by language key, as stored. */
  readonly genres: Readonly<Record<string, readonly string[]>>
  /** The ids of its cast, directors and creators. */
  readonly personIds: readonly number[]
  /** What is watched under it: its episodes or videos; empty for a title that is watched itself. */
  readonly childIds: readonly string[]
  /** Those of `childIds` that have a file. */
  readonly playableChildIds: readonly string[]
  /** It has a file, or something under it has: a monitored title with none cannot be played. */
  readonly playable: boolean
}

/** An episode of a series or a video of an album. */
export interface IndexedChild {
  readonly id: string
  readonly kind: MediaItemKind
  readonly parentId: string
  readonly title: string
  readonly fold: string
  readonly titles: TranslatedTitles
  readonly seasonNumber: number | null
  readonly episodeNumber: number | null
}

export interface IndexedPerson {
  readonly id: number
  readonly name: string
  readonly fold: string
  /** The titles that credit them. */
  readonly titleIds: readonly string[]
  /** Those of `titleIds` whose credit carries a picture the image plane can serve. */
  readonly photoTitleIds: readonly string[]
}

export interface LibraryIndex {
  /** The write count of the items collection this was read at. */
  readonly version: number
  readonly titles: readonly IndexedTitle[]
  readonly titleById: ReadonlyMap<string, IndexedTitle>
  readonly children: readonly IndexedChild[]
  readonly people: ReadonlyMap<number, IndexedPerson>
}

interface PersonDraft {
  readonly id: number
  readonly name: string
  readonly titleIds: string[]
  readonly photoTitleIds: string[]
}

function titlesOf(translations: TranslationMap | null | undefined): TranslatedTitles {
  const out: Record<string, string> = {}
  for (const [language, entry] of Object.entries(translations ?? {})) {
    if (entry.title !== null && entry.title !== '') out[language] = entry.title
  }
  return out
}

function listUnder(lists: Map<string, string[]>, parentId: string, id: string): void {
  const held = lists.get(parentId)
  if (held === undefined) lists.set(parentId, [id])
  else held.push(id)
}

/** Read the whole items collection, by key pages, into a {@link LibraryIndex}. Throws when a read fails. */
export async function buildLibraryIndex(
  db: LibraryDb,
  version: number,
  ageOf: AgeOf,
  onInvalid: (message: string) => void,
): Promise<LibraryIndex> {
  const titleRows = parseRows(
    TitleRowSchema,
    await walkByKey(db, ITEMS, 'id', { topLevel: true }, TITLE_COLUMNS),
    onInvalid,
  )
  const childRows = parseRows(
    ChildRowSchema,
    await walkByKey(db, ITEMS, 'id', { topLevel: false }, CHILD_COLUMNS),
    onInvalid,
  )
  const childIds = new Map<string, string[]>()
  const playableChildIds = new Map<string, string[]>()
  const children: IndexedChild[] = []
  for (const row of childRows) {
    if (row.parentId === null) continue
    children.push({
      id: row.id,
      kind: row.kind,
      parentId: row.parentId,
      title: row.title,
      fold: row.titleFold,
      titles: titlesOf(row.translations),
      seasonNumber: row.seasonNumber,
      episodeNumber: row.episodeNumber,
    })
    listUnder(childIds, row.parentId, row.id)
    if (row.filePath !== null) listUnder(playableChildIds, row.parentId, row.id)
  }
  const drafts = new Map<number, PersonDraft>()
  const titles: IndexedTitle[] = []
  for (const row of titleRows) {
    const credited = new Map<number, StoredPerson>()
    const details = row.details
    if (details !== null && details !== undefined) {
      for (const person of [...details.cast, ...details.directors, ...details.creators]) {
        const held = credited.get(person.id)
        // One credit per person and title; the one with a picture wins.
        if (held === undefined || (held.photo === null && person.photo !== null))
          credited.set(person.id, person)
      }
    }
    for (const person of credited.values()) {
      const draft = drafts.get(person.id) ?? {
        id: person.id,
        name: person.name,
        titleIds: [],
        photoTitleIds: [],
      }
      draft.titleIds.push(row.id)
      if (person.photo !== null && isPersonPhotoUrl(person.photo)) draft.photoTitleIds.push(row.id)
      drafts.set(person.id, draft)
    }
    const playableUnder = playableChildIds.get(row.id) ?? []
    titles.push({
      id: row.id,
      kind: row.kind,
      title: row.title,
      fold: row.titleFold,
      titles: titlesOf(row.translations),
      year: row.year,
      age: ageOf(details),
      addedAt: row.recentAt ?? row.addedAt,
      genres: details?.genres ?? {},
      personIds: [...credited.keys()],
      childIds: childIds.get(row.id) ?? [],
      playableChildIds: playableUnder,
      playable: row.filePath !== null || playableUnder.length > 0,
    })
  }
  const people = new Map<number, IndexedPerson>()
  for (const draft of drafts.values())
    people.set(draft.id, { ...draft, fold: foldTitle(draft.name) })
  return {
    version,
    titles,
    titleById: new Map(titles.map((title) => [title.id, title])),
    children,
    people,
  }
}

type AgeById = ReadonlyMap<string, MediaAgeStep>

interface ChildAges {
  readonly index: LibraryIndex
  readonly ages: Promise<AgeById>
}

interface IndexBuild {
  readonly version: number
  readonly promise: Promise<LibraryIndex>
}

/**
 * The one index of a running addon. It is built on the first read and kept until the items
 * collection is written; callers that arrive while it is being built share that one build. A build
 * that fails is an error to everyone waiting on it and is not kept: the next read builds again,
 * and a library that could not be read never looks like an empty one.
 */
export class LibraryIndexCache {
  private held: LibraryIndex | null = null
  private building: IndexBuild | null = null
  private childAges: ChildAges | null = null

  constructor(
    private readonly db: LibraryDb,
    private readonly logger: IScopedLogger,
    private readonly ageOf: AgeOf,
    private readonly now: () => number = Date.now,
  ) {}

  /** The index if it is in memory and nothing was written since; never builds one. */
  ready(): LibraryIndex | null {
    return this.held?.version === this.db.versions.of(ITEMS) ? this.held : null
  }

  async current(): Promise<LibraryIndex> {
    const version = this.db.versions.of(ITEMS)
    if (this.held?.version === version) return this.held
    if (this.building?.version === version) return this.building.promise
    const build: IndexBuild = { version, promise: this.build(version) }
    this.building = build
    try {
      const built = await build.promise
      // Written while it was read: it serves this caller and is not kept.
      if (this.db.versions.of(ITEMS) === version) this.held = built
      return built
    } finally {
      if (this.building === build) this.building = null
    }
  }

  /**
   * The ages of the episodes that have a rating of their own, read once per index and only when
   * asked. A read that fails throws and is not kept.
   */
  async ownChildAges(index: LibraryIndex): Promise<AgeById> {
    if (this.childAges?.index === index) return this.childAges.ages
    const reading: ChildAges = { index, ages: this.readChildAges() }
    this.childAges = reading
    try {
      return await reading.ages
    } catch (error) {
      if (this.childAges === reading) this.childAges = null
      throw error
    }
  }

  private async readChildAges(): Promise<AgeById> {
    const rows = parseRows(
      ChildAgeRowSchema,
      await walkByKey(this.db, ITEMS, 'id', { topLevel: false }, ['details']),
      (message) => this.logger.warn(`dropped an unreadable episode rating: ${message}`),
    )
    const ages = new Map<string, MediaAgeStep>()
    for (const row of rows) {
      const age = this.ageOf(row.details)
      if (age !== null) ages.set(row.id, age)
    }
    return ages
  }

  private async build(version: number): Promise<LibraryIndex> {
    const startedAt = this.now()
    let dropped = 0
    try {
      const built = await buildLibraryIndex(this.db, version, this.ageOf, () => {
        dropped += 1
      })
      this.logger.info('media library index built', {
        tags: {
          titles: built.titles.length,
          children: built.children.length,
          people: built.people.size,
          dropped,
          ms: this.now() - startedAt,
        },
      })
      return built
    } catch (error) {
      this.logger.warn('media library index could not be built', {
        tags: { reason: error instanceof Error ? error.message : String(error) },
      })
      throw error
    }
  }
}
