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
 */
import { defineRecordKinds } from '@dominevo/types/addon'
import { z } from 'zod'
import { isTitleKey } from './title-key.js'

const DAY_MS = 86_400_000
export const OCCURRENCE_TTL_MS = 30 * DAY_MS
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
})
export type StoredPoster = z.infer<typeof StoredPosterSchema>

export const OccurrenceBodySchema = z.object({
  /** `open`: more episodes may join. `sending`: closed, some target is owed. */
  state: z.enum(['open', 'sending', 'done']),
  kind: z.enum(['series', 'movie']),
  titleKey: z.string(),
  /** The library item of the series, or the movie. */
  titleId: z.string(),
  itemIds: z.array(z.string()).min(1),
  /** When the window closes, then when it is tried again. */
  dueAt: z.number().int(),
  closedAt: z.number().int().optional(),
  settledTargetIds: z.array(z.string()),
  posters: z.array(StoredPosterSchema),
  /** How it ended. */
  outcome: z.string().optional(),
})
export type OccurrenceBody = z.infer<typeof OccurrenceBodySchema>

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
})
