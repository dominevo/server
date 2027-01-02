/**
 * A list row may carry the device it is about (D1352). It travels as the `device` number of the
 * drawn item and no node of the tree binds it, so a reader that does not know it draws the row
 * exactly as before: the tree of a list with device ids is the tree of the same list without.
 * Disarm: drop `deviceId` from the row schema -> the list is refused; bind `$.device` in a node
 * -> the two trees differ.
 */
import { describe, expect, it } from 'vitest'
import {
  judgeNotificationBlocks,
  type NotificationContent,
  NotificationContentDataSchema,
  NotificationListRowSchema,
} from '../../index.js'

function drawn(rows: readonly unknown[]): NotificationContent {
  const verdict = judgeNotificationBlocks([
    { kind: 'list', sections: [{ title: 'Offline', rows }] },
  ])
  if (!verdict.ok) throw new Error(`${verdict.reason} ${verdict.detail ?? ''}`)
  return verdict.content
}

const PLAIN = [{ title: 'Porch' }, { title: 'Hallway', detail: 'Sensor' }]
const WITH_DEVICE = [
  { title: 'Porch', deviceId: 41 },
  { title: 'Hallway', detail: 'Sensor' },
]

describe('a list row that names its device', () => {
  it('is a valid row, and only a positive whole number is a device', () => {
    expect(NotificationListRowSchema.safeParse({ title: 'Porch', deviceId: 41 }).success).toBe(true)
    expect(NotificationListRowSchema.safeParse({ title: 'Porch', deviceId: 0 }).success).toBe(false)
    expect(NotificationListRowSchema.safeParse({ title: 'Porch', deviceId: 1.5 }).success).toBe(
      false,
    )
  })

  it('travels as the `device` number of its item, absent on a row about none', () => {
    const items = drawn(WITH_DEVICE).data.collections['b0.items'] ?? []
    expect(items.map((item) => item['device'])).toEqual([{ t: 'number', v: 41 }, undefined])
  })

  it('draws the same tree as the list without it, and its data is valid content data', () => {
    const content = drawn(WITH_DEVICE)
    expect(content.tree).toEqual(drawn(PLAIN).tree)
    expect(JSON.stringify(content.tree)).not.toContain('device')
    expect(NotificationContentDataSchema.safeParse(content.data).success).toBe(true)
  })
})
