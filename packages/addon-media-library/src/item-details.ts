import { z } from 'zod'

/**
 * What a metadata source holds about one item beyond its plot: genres, runtime, rating, crew and
 * cast. Stored with the item (a JSON column), never handed to a client as is: a person's `photo` is
 * the SOURCE's https URL, and a client gets an image-plane handle instead (`personImageKey`).
 */
export const StoredPersonSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  /** The source's https URL of the profile picture; `null` when it has none. Never sent to a client. */
  photo: z.string().nullable(),
})
export type StoredPerson = z.infer<typeof StoredPersonSchema>

export const StoredCastSchema = StoredPersonSchema.extend({
  character: z.string().nullable(),
  order: z.number().int().nonnegative(),
})
export type StoredCast = z.infer<typeof StoredCastSchema>

export const ItemDetailsSchema = z.object({
  /** Genre names by language tag (lower-case, as `translations`): a source answers them in the language it was asked. */
  genres: z.record(z.string(), z.array(z.string())),
  runtimeMinutes: z.number().int().positive().nullable(),
  certification: z.string().nullable(),
  /**
   * The country whose board wrote `certification` (ISO 3166-1 alpha-2): the same letter is another
   * age elsewhere. Absent on details stored before it was kept.
   */
  certificationCountry: z.string().optional(),
  creators: z.array(StoredPersonSchema),
  directors: z.array(StoredPersonSchema),
  writers: z.array(StoredPersonSchema),
  cast: z.array(StoredCastSchema),
  guestStars: z.array(StoredCastSchema),
  /**
   * The YouTube key of the trailer; `null` when the source lists none, absent when it was never
   * asked (details stored before trailers were kept, or a source that has none to give).
   */
  trailer: z
    .string()
    .regex(/^[\w-]{6,20}$/)
    .nullable()
    .optional(),
})
export type ItemDetails = z.infer<typeof ItemDetailsSchema>

export const EMPTY_DETAILS: ItemDetails = {
  genres: {},
  runtimeMinutes: null,
  certification: null,
  creators: [],
  directors: [],
  writers: [],
  cast: [],
  guestStars: [],
}

/** The web page of a stored trailer: it is opened in a browser, never played in the app. */
export function trailerUrlOf(details: ItemDetails): string | null {
  return details.trailer == null ? null : `https://www.youtube.com/watch?v=${details.trailer}`
}

/** What the image plane serves for an item: its two artworks, and a person of its credits (`person-<id>`). */
export type ImageKind =
  | 'poster'
  | 'fanart'
  | `person-${number}`
  | `season-${number}`
  /** A picture offered for a season: `auto`, or the id the hub listed it under. */
  | `cover-${number}-${string}`

const COVER_KEY = /^cover-(\d{1,4})-(auto|[0-9a-f]{16})$/

const PERSON_KEY = /^person-(\d{1,12})$/
const SEASON_KEY = /^season-(\d{1,4})$/

export function personImageKey(personId: number): ImageKind {
  return `person-${personId}`
}

export function isImageKind(value: string | undefined): value is ImageKind {
  return (
    value === 'poster' ||
    value === 'fanart' ||
    (value !== undefined &&
      (PERSON_KEY.test(value) || SEASON_KEY.test(value) || COVER_KEY.test(value)))
  )
}

export function coverImageKey(season: number, coverId: string): ImageKind {
  return `cover-${season}-${coverId}`
}

/** What a cover key names, or `null` for any other key. */
export function coverOfImageKey(
  kind: ImageKind,
): { readonly season: number; readonly coverId: string } | null {
  const match = COVER_KEY.exec(kind)
  const [, season, coverId] = match ?? []
  return season === undefined || coverId === undefined ? null : { season: Number(season), coverId }
}

/** The image key of one season's poster. */
export function seasonImageKey(season: number): ImageKind {
  return `season-${season}`
}

/** The season number an image key names, or `null` for any other key. */
export function seasonOfImageKey(kind: ImageKind): number | null {
  const found = SEASON_KEY.exec(kind)
  return found?.[1] === undefined ? null : Number(found[1])
}

/** The only host a person's photo is fetched from; a stored URL on any other host is never served. */
export const PERSON_PHOTO_HOST = 'image.tmdb.org'

export function isPersonPhotoUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' && url.hostname === PERSON_PHOTO_HOST
}

/** The person id an image key names, or `null` for a poster or a fanart. */
export function personIdOf(kind: ImageKind): number | null {
  const found = PERSON_KEY.exec(kind)
  return found?.[1] === undefined ? null : Number(found[1])
}

/** The profile picture URL stored for `personId` among the credits of `details`, or `null`. */
export function personPhotoOf(details: ItemDetails, personId: number): string | null {
  const everyone: readonly StoredPerson[] = [
    ...details.cast,
    ...details.guestStars,
    ...details.creators,
    ...details.directors,
    ...details.writers,
  ]
  return everyone.find((person) => person.id === personId)?.photo ?? null
}
