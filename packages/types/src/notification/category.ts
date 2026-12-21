import { type NotificationGlyph, CATEGORY_FACE_IDS } from './face.js'

import { NOTIFICATION_CATEGORIES, type NotificationCategory } from './category-values.js'

export {
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  NotificationCategorySchema,
} from './category-values.js'

/** How a category looks: its id (the id shipped phones already file and mute it under), name, icon and colour. */
export interface NotificationCategorySpec {
  readonly id: string
  readonly label: string
  /** Absent: no icon, the phone draws the sender's initials. */
  readonly glyph?: NotificationGlyph
  readonly color: string
}

export const NOTIFICATION_CATEGORY_SPECS: Readonly<
  Record<NotificationCategory, NotificationCategorySpec>
> = {
  alarm: {
    id: CATEGORY_FACE_IDS.alarm,
    label: 'Alarm',
    glyph: 'alarm',
    color: '#DC2626',
  },
  detections: {
    id: CATEGORY_FACE_IDS.regular,
    label: 'Detections',
    color: '#3B82F6',
  },
  home: {
    id: CATEGORY_FACE_IDS.home,
    label: 'Home',
    color: '#16A34A',
  },
  media: {
    id: CATEGORY_FACE_IDS.media,
    label: 'Media',
    glyph: 'package',
    color: '#8B5CF6',
  },
  system: {
    id: CATEGORY_FACE_IDS.admin,
    label: 'Admin',
    glyph: 'gear',
    color: '#6B7280',
  },
}

/** A notification with no category is a system one. */
export function categoryOrSystem(category: NotificationCategory | undefined): NotificationCategory {
  return category ?? 'system'
}

/** The category a face id stands for, or null for any other id. */
export function categoryOfFaceId(faceId: string): NotificationCategory | null {
  for (const id of NOTIFICATION_CATEGORIES) {
    if (NOTIFICATION_CATEGORY_SPECS[id].id === faceId) return id
  }
  return null
}
