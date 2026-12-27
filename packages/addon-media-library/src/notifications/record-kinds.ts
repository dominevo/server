/**
 * What the notifications keep: the rules people and administrators made, and one row per thing that
 * became ready, from the first file to the last target.
 *
 * @durable class=config owner=media-library
 *   write="a save, a switch or a delete of a rule through `app-rules`; the choice on a notification
 *     adds a series to the person's own rule; a sent notification notes when"
 *   retention="a row goes when its rule is deleted or its owner is removed"
 * @durable class=ledger owner=media-library
 *   write="a new file of a followed title opens or extends a row; the send pass closes it, notes each
 *     target it is done with and the posters it stored"
 *   retention="the engine's daily sweep deletes rows older than 30 days; their posters go after 7"
 * @durable class=ledger owner=media-library
 *   write="a scan names a new file before it stores its item; the send pass deletes the row once it
 *     knows whether the title is followed"
 *   retention="a row goes when it was looked at, at most a day later; the daily sweep deletes what is
 *     older than 2 days"
 * @durable class=ledger owner=media-library
 *   write="the send pass closes an occurrence: one row per film or episode that was announced"
 *   retention="the daily sweep deletes what was announced more than three years ago"
 */
import { StoredRuleDeliverySchema } from '@dominevo/types'
import { defineRecordKinds } from '@dominevo/types/addon'
import { z } from 'zod'
import { ItemRowSchema } from '../rows.js'
import { isTitleKey } from './title-key.js'

const DAY_MS = 86_400_000
export const OCCURRENCE_TTL_MS = 30 * DAY_MS
export const ARRIVAL_TTL_MS = 2 * DAY_MS
export const ANNOUNCED_TTL_MS = 3 * 365 * DAY_MS
export const TITLES_MAX = 500
export const TARGETS_MAX = 50

const TitleKeysSchema = z.array(z.string().refine(isTitleKey)).max(TITLES_MAX)

/** A key this version does not know is kept: a newer one stored it. */
export const ReadyConfigSchema = z.looseObject({
  scope: z.enum(['all', 'chosen']).default('all'),
  /** With `chosen`: the followed titles. */
  titles: TitleKeysSchema.default([]),
  /** Personal rule only: titles this person is never told about, by a rule for everyone either. */
  exceptTitles: TitleKeysSchema.default([]),
  /** Empty: nothing is sent. */
  targetIds: z.array(z.string().min(1)).max(TARGETS_MAX).default([]),
})
export type ReadyConfig = z.infer<typeof ReadyConfigSchema>

export const ReadyRuleBodySchema = z.object({
  /** `null`: a rule for everyone. */
  ownerUserId: z.string().min(1).nullable(),
  name: z.string(),
  enabled: z.boolean(),
  delivery: StoredRuleDeliverySchema,
  config: ReadyConfigSchema,
  rev: z.number().int().min(1),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  lastSentAt: z.number().int().optional(),
})
export type ReadyRuleBody = z.infer<typeof ReadyRuleBodySchema>

export const StoredPosterSchema = z.object({
  artifactId: z.string(),
  /** `null`: any signed-in person, for a target that belongs to nobody. */
  readers: z.array(z.string()).nullable(),
  /** `false`: noted, and the hub's store was not known to keep it yet. Never sent. */
  committed: z.boolean(),
})
export type StoredPoster = z.infer<typeof StoredPosterSchema>

export const OccurrenceBodySchema = z.object({
  /** `open`: more episodes may join. `sending`: closed, some target is owed. */
  state: z.enum(['open', 'sending', 'done']),
  kind: z.enum(['series', 'movie']),
  titleKey: z.string(),
  /** The library item of the series, or the movie. */
  titleId: z.string(),
  /** What arrived. A part (the movie, or one episode) may be held by several files. */
  items: z.array(z.object({ id: z.string(), part: z.string() })).min(1),
  /** When the window closes, then when it is tried again. */
  dueAt: z.number().int(),
  closedAt: z.number().int().optional(),
  settledTargetIds: z.array(z.string()),
  posters: z.array(StoredPosterSchema),
  /** How it ended. */
  outcome: z.string().optional(),
})
export type OccurrenceBody = z.infer<typeof OccurrenceBodySchema>

/** A file that appeared, until it is known whether somebody follows its title. The id is the item's. */
export const ArrivalBodySchema = z.object({
  file: z.object({
    kind: ItemRowSchema.shape.kind,
    parentId: z.string().nullable(),
    title: z.string(),
    year: z.number().nullable(),
    seasonNumber: z.number().nullable(),
    episodeNumber: z.number().nullable(),
    tmdbId: z.number().nullable(),
    heldBefore: z.boolean(),
  }),
  dueAt: z.number().int(),
})
export type ArrivalBody = z.infer<typeof ArrivalBodySchema>

/** The id says it all: `<titleKey>/<part>` was announced, at `at`. */
export const AnnouncedBodySchema = z.object({})
export type AnnouncedBody = z.infer<typeof AnnouncedBodySchema>

export const readyRecordKinds = defineRecordKinds({
  'ready-rules': {
    schema: ReadyRuleBodySchema,
    class: 'config',
    writeTrigger:
      'a save, a switch or a delete through `app-rules`; the choice on a notification; a sent notification notes when',
    device: 'none',
    at: 'none',
    retention: { none: 'a row goes when its rule is deleted or its owner is removed' },
  },
  'ready-occurrences': {
    schema: OccurrenceBodySchema,
    database: 'events',
    class: 'ledger',
    writeTrigger:
      'a new file of a followed title opens or extends a row; the send pass closes it and notes each target and poster',
    device: 'none',
    at: 'required',
    indexes: [
      { name: 'state_due', fields: ['state', 'dueAt'] },
      { name: 'title', fields: ['titleKey'] },
    ],
    retention: { ttlMs: OCCURRENCE_TTL_MS, from: 'at' },
  },
  'ready-arrivals': {
    schema: ArrivalBodySchema,
    database: 'events',
    class: 'ledger',
    writeTrigger:
      'a scan names a new file before it stores its item; the send pass deletes the row once it was looked at',
    device: 'none',
    at: 'required',
    indexes: [{ name: 'due', fields: ['dueAt'] }],
    retention: { ttlMs: ARRIVAL_TTL_MS, from: 'at' },
  },
  'ready-announced': {
    schema: AnnouncedBodySchema,
    database: 'events',
    class: 'ledger',
    writeTrigger:
      'the send pass closes an occurrence: one row per film or episode that was announced',
    device: 'none',
    at: 'required',
    retention: { ttlMs: ANNOUNCED_TTL_MS, from: 'at' },
  },
})
