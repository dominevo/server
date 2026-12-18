import { describe, expect, it } from 'vitest'
import { SYSTEM_BUCKET_IDS } from '../buckets.js'
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_SPECS,
  NotificationCategorySchema,
  categoryOrSystem,
  categoryOfSystemBucket,
} from '../category.js'
import { NotificationSchema } from '../../capabilities/notification-output.cap.js'

describe('notification category', () => {
  it('has the five categories, each filed under a system bucket id', () => {
    expect([...NOTIFICATION_CATEGORIES]).toEqual(['alarm', 'detections', 'home', 'media', 'system'])
    expect(NOTIFICATION_CATEGORY_SPECS.system.id).toBe(SYSTEM_BUCKET_IDS.admin)
    expect(NOTIFICATION_CATEGORY_SPECS.alarm.id).toBe(SYSTEM_BUCKET_IDS.alarm)
    expect(NOTIFICATION_CATEGORY_SPECS.detections.id).toBe(SYSTEM_BUCKET_IDS.regular)
    expect(NOTIFICATION_CATEGORY_SPECS.media.id).toBe(SYSTEM_BUCKET_IDS.media)
    expect(NOTIFICATION_CATEGORY_SPECS.media.id).toMatch(/0004$/)
    expect(NOTIFICATION_CATEGORY_SPECS.home.id).toBe(SYSTEM_BUCKET_IDS.home)
    expect(NOTIFICATION_CATEGORY_SPECS.home.id).toMatch(/0005$/)
  })

  it('the faces: Admin with a gear, Home and Detections with no icon (planning#1259)', () => {
    expect(NOTIFICATION_CATEGORY_SPECS.system).toMatchObject({
      label: 'Admin',
      glyph: 'gear',
      color: '#6B7280',
    })
    expect(NOTIFICATION_CATEGORY_SPECS.home).toMatchObject({ label: 'Home', color: '#16A34A' })
    expect(NOTIFICATION_CATEGORY_SPECS.detections).toMatchObject({
      label: 'Detections',
      color: '#3B82F6',
    })
    expect(NOTIFICATION_CATEGORY_SPECS.home.glyph).toBeUndefined()
    expect(NOTIFICATION_CATEGORY_SPECS.detections.glyph).toBeUndefined()
  })

  it('every spec has a label and a #RRGGBB colour', () => {
    for (const id of NOTIFICATION_CATEGORIES) {
      const spec = NOTIFICATION_CATEGORY_SPECS[id]
      expect(spec.label.length).toBeGreaterThan(0)
      expect(spec.color).toMatch(/^#[0-9a-fA-F]{6}$/)
    }
  })

  it('a missing category means system', () => {
    expect(categoryOrSystem(undefined)).toBe('system')
    expect(categoryOrSystem('media')).toBe('media')
  })

  it('maps a system bucket id to its category, and a user bucket to nothing', () => {
    expect(categoryOfSystemBucket(SYSTEM_BUCKET_IDS.alarm)).toBe('alarm')
    expect(categoryOfSystemBucket(SYSTEM_BUCKET_IDS.admin)).toBe('system')
    expect(categoryOfSystemBucket('someone-elses')).toBeNull()
  })

  it('the schema accepts only the four ids', () => {
    expect(NotificationCategorySchema.safeParse('media').success).toBe(true)
    expect(NotificationCategorySchema.safeParse('regular').success).toBe(false)
  })

  it('NotificationSchema.category is optional', () => {
    expect(NotificationSchema.parse({ body: 'x' }).category).toBeUndefined()
    expect(NotificationSchema.parse({ body: 'x', category: 'alarm' }).category).toBe('alarm')
  })
})
