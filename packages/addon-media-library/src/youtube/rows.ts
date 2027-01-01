/** The collections YouTube in Media keeps, and the rows read back from them: parsed, never trusted. */
import { z } from 'zod'
import type { DbCollectionDeclaration } from '../db.js'

export const YT_FOLLOWS = 'media-library:youtube-follows'
export const YT_CACHE = 'media-library:youtube-cache'
export const YT_QUOTA = 'media-library:youtube-quota'
export const YT_SHARES = 'media-library:youtube-shares'

export const YOUTUBE_COLLECTIONS: readonly DbCollectionDeclaration[] = [
  {
    collection: YT_FOLLOWS,
    columns: [
      { name: 'userId', type: 'TEXT', notNull: true },
      { name: 'channelId', type: 'TEXT', notNull: true },
      { name: 'followedAt', type: 'INTEGER', notNull: true },
    ],
    primaryKey: ['userId', 'channelId'],
    withoutRowid: true,
    indexes: [{ name: 'youtube_follows_channel', columns: ['channelId'] }],
  },
  {
    collection: YT_CACHE,
    columns: [
      { name: 'cacheKey', type: 'TEXT', notNull: true },
      { name: 'body', type: 'JSON', notNull: true },
      { name: 'fetchedAt', type: 'INTEGER', notNull: true },
    ],
    primaryKey: ['cacheKey'],
    withoutRowid: true,
    indexes: [{ name: 'youtube_cache_fetched', columns: ['fetchedAt'] }],
  },
  {
    collection: YT_QUOTA,
    columns: [
      { name: 'keyId', type: 'TEXT', notNull: true },
      { name: 'day', type: 'TEXT', notNull: true },
      { name: 'searches', type: 'INTEGER', notNull: true },
      { name: 'reads', type: 'INTEGER', notNull: true },
      { name: 'searchesRefused', type: 'BOOLEAN', notNull: true },
      { name: 'readsRefused', type: 'BOOLEAN', notNull: true },
    ],
    primaryKey: ['keyId', 'day'],
    withoutRowid: true,
  },
  {
    collection: YT_SHARES,
    columns: [
      { name: 'userId', type: 'TEXT', notNull: true },
      { name: 'day', type: 'TEXT', notNull: true },
      { name: 'searches', type: 'INTEGER', notNull: true },
      { name: 'reads', type: 'INTEGER', notNull: true },
    ],
    primaryKey: ['userId', 'day'],
    withoutRowid: true,
  },
]

export const FollowRowSchema = z.object({
  userId: z.string().min(1),
  channelId: z.string().min(1),
  followedAt: z.number(),
})
export type FollowRow = z.infer<typeof FollowRowSchema>

export const CacheRowSchema = z.object({
  cacheKey: z.string().min(1),
  body: z.unknown(),
  fetchedAt: z.number(),
})
export type CacheRow = z.infer<typeof CacheRowSchema>

/** SQLite hands a BOOLEAN back as 0 / 1. */
const StoredFlag = z
  .union([z.boolean(), z.number()])
  .transform((value) => value === true || value === 1)

export const QuotaRowSchema = z.object({
  keyId: z.string().min(1),
  day: z.string().min(1),
  searches: z.number().int().nonnegative(),
  reads: z.number().int().nonnegative(),
  searchesRefused: StoredFlag,
  readsRefused: StoredFlag,
})
export type QuotaRow = z.infer<typeof QuotaRowSchema>

export const ShareRowSchema = z.object({
  userId: z.string().min(1),
  day: z.string().min(1),
  searches: z.number().int().nonnegative(),
  reads: z.number().int().nonnegative(),
})
export type ShareRow = z.infer<typeof ShareRowSchema>
