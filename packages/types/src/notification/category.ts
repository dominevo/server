import { z } from 'zod'
import { type BucketGlyph, SYSTEM_BUCKET_IDS } from './buckets.js'

/**
 * What KIND of notification something is (planning#1042). The source sets it, a rule never picks
 * it. It is independent of WHO receives the notification: it drives the sender identity on a
 * phone, the grouping and the default audience.
 */
export const NOTIFICATION_CATEGORIES = ['alarm', 'detections', 'media', 'system'] as const
export const NotificationCategorySchema = z.enum(NOTIFICATION_CATEGORIES)
export type NotificationCategory = z.infer<typeof NotificationCategorySchema>

/** How a category looks: its id (a system bucket id, so a shipped phone keeps filing it), name, icon and colour. */
export interface NotificationCategorySpec {
  readonly id: string
  readonly label: string
  readonly glyph: BucketGlyph
  readonly color: string
}

export const NOTIFICATION_CATEGORY_SPECS: Readonly<
  Record<NotificationCategory, NotificationCategorySpec>
> = {
  alarm: { id: SYSTEM_BUCKET_IDS.alarm, label: 'Alarm', glyph: 'alarm', color: '#DC2626' },
  detections: {
    id: SYSTEM_BUCKET_IDS.regular,
    label: 'Detections',
    glyph: 'camera',
    color: '#3B82F6',
  },
  media: { id: SYSTEM_BUCKET_IDS.media, label: 'Media', glyph: 'package', color: '#8B5CF6' },
  system: { id: SYSTEM_BUCKET_IDS.admin, label: 'System', glyph: 'shield', color: '#6B7280' },
}

/** A notification with no category is a system one. */
export function categoryOrSystem(category: NotificationCategory | undefined): NotificationCategory {
  return category ?? 'system'
}

/** The category a system bucket id stands for, or null for any other id. */
export function categoryOfSystemBucket(bucketId: string): NotificationCategory | null {
  for (const id of NOTIFICATION_CATEGORIES) {
    if (NOTIFICATION_CATEGORY_SPECS[id].id === bucketId) return id
  }
  return null
}
