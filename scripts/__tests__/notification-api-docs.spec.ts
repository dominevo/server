/**
 * The notification API reference of docs/architecture/notifications.md, held to the code
 * (planning#1607): every field a door takes, every refusal word it answers and every limit, read
 * from the page itself. The examples are run by `notify-route.spec.ts` and `raise-example.spec.ts`.
 *
 * Disarm: add a field to a door's schema, or change a constant, without the page -> red.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  GROUP_POST_MEMBER_STATUSES,
  GroupMessageFieldsSchema,
  NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE,
  NOTIFICATION_BLOCKS_SENT_LIMITS,
  NOTIFICATION_BLOCKS_CARRIED_MAX,
  NOTIFICATION_BLOCKS_TEXT_MAX,
  NOTIFICATION_CLOSED_LINE_MAX,
  NOTIFICATION_CLOSED_LINES,
  NOTIFICATION_CONTENT_MAX_BYTES,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
  NOTIFICATION_CONTENT_REFUSALS,
  NOTIFICATION_LIST_MAX_ROWS,
  NOTIFICATION_LIST_MAX_SENT_TEXT,
  NOTIFICATION_LIST_MAX_TEXT,
  NOTIFICATION_LIST_MAX_VALUE,
  NOTIFICATION_MAX_BLOCKS,
  NOTIFICATION_TEXT_LINES_MAX,
  NOTIFICATION_RAISE_MAX_CHOICES,
  NOTIFICATION_RAISE_MAX_SUBJECT_IDS,
  NotificationCancelStatusSchema,
  NotificationListBlockSchema,
  NotificationListRowSchema,
  NotificationListSectionSchema,
  NotificationListToneSchema,
  NotificationRaiseInputSchema,
  NotificationRaiseRefusedReasonSchema,
  NotificationSendTranslationSchema,
  POST_BODY_MAX,
  POST_TITLE_MAX,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { CONTENT_SET_POSTS_MAX } from '../../packages/addon-post-analysis/src/notification-center/content-set.js'
import { DELIVERY_INDEX_POSTS_MAX } from '../../packages/addon-post-analysis/src/notification-center/delivery-index.js'
import {
  RAISE_ADDON_WINDOW_MAX,
  RAISE_PENDING_CONTENT_MAX_BYTES,
  RAISE_PENDING_MAX,
  RAISE_TARGET_DAY_MAX,
  RAISE_TARGET_WINDOW_MAX,
  RAISE_WINDOW_MS,
} from '../../packages/addon-post-analysis/src/notification-center/raise/limits.js'
import {
  GROUP_SEND_BURST,
  GROUP_SEND_REFILL_MS,
  SENDER_SEND_BURST,
  SENDER_SEND_REFILL_MS,
} from '../../packages/system/src/builtins/core-notifier/group-send-limiter.js'
import { PUBLIC_PLANE_FAILURE_RATE } from '../../server/backend/src/auth/addon-route-auth.js'

const LIMITS: Readonly<Record<string, number>> = {
  POST_TITLE_MAX,
  POST_BODY_MAX,
  GROUP_SEND_BURST,
  GROUP_SEND_REFILL_MS,
  SENDER_SEND_BURST,
  SENDER_SEND_REFILL_MS,
  'PUBLIC_PLANE_FAILURE_RATE.max': PUBLIC_PLANE_FAILURE_RATE.max,
  RAISE_WINDOW_MS,
  RAISE_ADDON_WINDOW_MAX,
  RAISE_TARGET_WINDOW_MAX,
  RAISE_TARGET_DAY_MAX,
  RAISE_PENDING_MAX,
  RAISE_PENDING_CONTENT_MAX_BYTES,
  NOTIFICATION_RAISE_MAX_CHOICES,
  NOTIFICATION_RAISE_MAX_SUBJECT_IDS,
  NOTIFICATION_MAX_BLOCKS,
  NOTIFICATION_LIST_MAX_ROWS,
  NOTIFICATION_LIST_MAX_SENT_TEXT,
  NOTIFICATION_LIST_MAX_TEXT,
  NOTIFICATION_LIST_MAX_VALUE,
  NOTIFICATION_TEXT_LINES_MAX,
  CONTENT_SET_POSTS_MAX,
  DELIVERY_INDEX_POSTS_MAX,
  'NOTIFICATION_BLOCKS_SENT_LIMITS.characters': NOTIFICATION_BLOCKS_SENT_LIMITS.characters,
  'NOTIFICATION_BLOCKS_SENT_LIMITS.values': NOTIFICATION_BLOCKS_SENT_LIMITS.values,
  NOTIFICATION_CONTENT_PAGED_MAX_ROWS,
  NOTIFICATION_CONTENT_MAX_BYTES,
  NOTIFICATION_BLOCK_MAX_ROWS_PER_PAGE,
  NOTIFICATION_BLOCKS_CARRIED_MAX,
  NOTIFICATION_BLOCKS_TEXT_MAX,
  NOTIFICATION_CLOSED_LINES,
  NOTIFICATION_CLOSED_LINE_MAX,
}

const page = readFileSync(
  resolve(import.meta.dirname, '../../docs/architecture/notifications.md'),
  'utf8',
)

function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from)
  if (start < 0) throw new Error(`the page has no "${from}"`)
  const end = text.indexOf(to, start + from.length)
  return text.slice(start, end < 0 ? undefined : end)
}
const reference = between(page, '## The notification API', '\n## ')
const part = (title: string): string => between(reference, `### ${title}`, '\n### ')

/** The names in the first cell of the "Field" table of a part. */
const named = (text: string): string[] =>
  [...between(text, '| Field |', '\n\n').matchAll(/^\| `([^`]+)` \|/gm)].flatMap(
    (row) => row[1] ?? [],
  )

describe('the notification API reference', () => {
  it('lists every field of POST /api/notify, and no other', () => {
    expect(named(part('The outside door')).toSorted()).toEqual(
      [...Object.keys(GroupMessageFieldsSchema.shape), 'groupId', 'magicCode'].toSorted(),
    )
  })

  it('lists every field of a raise, and no other', () => {
    expect(named(part('The addon door')).toSorted()).toEqual(
      Object.keys(NotificationRaiseInputSchema.shape).toSorted(),
    )
  })

  it('lists every field of a list block', () => {
    expect(named(part('The `list` block')).toSorted()).toEqual(
      [
        ...Object.keys(NotificationListBlockSchema.shape),
        ...Object.keys(NotificationListSectionSchema.shape).map((key) => `sections[].${key}`),
        ...Object.keys(NotificationListRowSchema.shape).map((key) => `rows[].${key}`),
      ].toSorted(),
    )
  })

  it.each([
    ['the raise', NotificationRaiseRefusedReasonSchema.options],
    ['the blocks', NOTIFICATION_CONTENT_REFUSALS],
    ['a cancel', NotificationCancelStatusSchema.options],
    ['a post', GROUP_POST_MEMBER_STATUSES],
    ['the tones', NotificationListToneSchema.options],
    ['a translation', Object.keys(NotificationSendTranslationSchema.shape)],
  ])('names every word of %s', (_what, words) => {
    expect(words.filter((word) => !reference.includes(`\`${word}\``))).toEqual([])
  })

  it('states every limit as the constant has it', () => {
    const stated = [...part('Limits').matchAll(/^\| `([^`]+)` \| ([\d ]+) \|/gm)].map((row) => [
      row[1],
      Number((row[2] ?? '').replaceAll(' ', '')),
    ])
    expect(Object.fromEntries(stated)).toEqual(LIMITS)
  })
})
