import { z } from 'zod'

/**
 * What KIND of notification something is (planning#1042). A leaf module on purpose: the event-kind
 * registry lives in the addon-runner closure, and `category.ts` pulls the bucket schemas with it.
 */
export const NOTIFICATION_CATEGORIES = ['alarm', 'detections', 'home', 'media', 'system'] as const
export const NotificationCategorySchema = z.enum(NOTIFICATION_CATEGORIES)
export type NotificationCategory = z.infer<typeof NotificationCategorySchema>
