import { describe, expect, it } from 'vitest'
import { mintDeliveryRef } from '../delivery-ref.js'
import { NotificationOpenSchema, decideOpenTarget } from '../open-target.js'

describe('decideOpenTarget (planning#1441)', () => {
  it('a detection opens the viewer camera at the moment, with the camera icon', () => {
    expect(
      decideOpenTarget({ subject: { kind: 'camera', deviceId: 42, atMs: 1_700_000_000_000 } }),
    ).toEqual({ app: 'viewer', target: 'camera:42@1700000000000', icon: 'camera' })
  })

  it('a camera with no moment names the camera alone', () => {
    expect(decideOpenTarget({ subject: { kind: 'camera', deviceId: 42 } })).toEqual({
      app: 'viewer',
      target: 'camera:42',
      icon: 'camera',
    })
  })

  it('names nothing for a device id that is not a camera id', () => {
    expect(decideOpenTarget({ subject: { kind: 'camera', deviceId: 0, atMs: 5 } })).toBeUndefined()
    expect(decideOpenTarget({ subject: { kind: 'camera', deviceId: 1.5 } })).toBeUndefined()
  })

  it('a media library item opens the media app at the item', () => {
    expect(decideOpenTarget({ subject: { kind: 'media-item', itemId: 'it-9' } })).toEqual({
      app: 'media',
      target: 'item:it-9',
      icon: 'film',
    })
  })

  it('a calendar day and a calendar event open the calendar app', () => {
    expect(decideOpenTarget({ subject: { kind: 'calendar-day', day: '2026-12-21' } })).toEqual({
      app: 'calendar',
      target: 'day:2026-12-21',
      icon: 'calendar-days',
    })
    expect(decideOpenTarget({ subject: { kind: 'calendar-event', eventId: 'ev-1' } })).toEqual({
      app: 'calendar',
      target: 'event:ev-1',
      icon: 'calendar-days',
    })
  })

  it('a delivery opens that notification in the Notifications history, by its opaque reference', () => {
    const ref = mintDeliveryRef()
    expect(decideOpenTarget({ subject: { kind: 'delivery', deliveryRef: ref } })).toEqual({
      app: 'notifications',
      target: `delivery:${ref}`,
      icon: 'bell',
    })
  })

  it('never names a delivery by anything but the opaque reference (no internal id)', () => {
    expect(
      decideOpenTarget({ subject: { kind: 'delivery', deliveryRef: 'rule-1:ev-1:tgt-1' } }),
    ).toBeUndefined()
  })

  it('a system event opens the admin page it taps into, as a url', () => {
    expect(
      decideOpenTarget({
        subject: { kind: 'admin-page', url: 'https://hub.example.test/admin/nodes' },
      }),
    ).toEqual({ url: 'https://hub.example.test/admin/nodes', icon: 'settings' })
  })

  it('an authored or supplied click url wins over every subject and becomes a url', () => {
    expect(
      decideOpenTarget({
        authoredUrl: 'https://example.test/x',
        subject: { kind: 'camera', deviceId: 42, atMs: 1 },
      }),
    ).toEqual({ url: 'https://example.test/x', icon: 'external-link' })
  })

  it('an empty authored url is no url', () => {
    expect(
      decideOpenTarget({ authoredUrl: '', subject: { kind: 'camera', deviceId: 42 } }),
    ).toEqual({ app: 'viewer', target: 'camera:42', icon: 'camera' })
  })

  it('names nothing for a notification with no subject and no url', () => {
    expect(decideOpenTarget({ subject: { kind: 'none' } })).toBeUndefined()
  })

  it('the schema accepts both variants and refuses a target without a kind', () => {
    expect(NotificationOpenSchema.safeParse({ app: 'media', target: 'item:1' }).success).toBe(true)
    expect(
      NotificationOpenSchema.safeParse({ url: 'https://example.test/', icon: 'x' }).success,
    ).toBe(true)
    expect(NotificationOpenSchema.safeParse({ app: 'media', target: 'nokind' }).success).toBe(false)
    expect(NotificationOpenSchema.safeParse({ app: 'media' }).success).toBe(false)
  })

  it.each([
    'javascript:alert(1)',
    'file:///etc/hosts',
    'intent://scan/#Intent;scheme=zxing;end',
    'tel:+390000000',
    'myapp://camera/1',
    '/system/addons',
    'example.test/x',
  ])('carries no open for the link %s, authored or hub-built', (url) => {
    expect(
      decideOpenTarget({ authoredUrl: url, subject: { kind: 'camera', deviceId: 42 } }),
    ).toBeUndefined()
    expect(decideOpenTarget({ subject: { kind: 'admin-page', url } })).toBeUndefined()
  })

  it('accepts http and https links in any letter case', () => {
    expect(
      decideOpenTarget({ authoredUrl: 'http://10.0.0.1:8080/a', subject: { kind: 'none' } }),
    ).toMatchObject({
      url: 'http://10.0.0.1:8080/a',
    })
    expect(
      decideOpenTarget({ authoredUrl: 'HTTPS://example.test/a', subject: { kind: 'none' } }),
    ).toMatchObject({
      url: 'HTTPS://example.test/a',
    })
  })
})

describe('an app screen its own addon named (planning#1504)', () => {
  it('opens the named app at the named target, with that app icon', () => {
    expect(
      decideOpenTarget({ subject: { kind: 'app-target', app: 'calendar', target: 'event:ev-1' } }),
    ).toEqual({ app: 'calendar', target: 'event:ev-1', icon: 'calendar-days' })
  })

  it('an app the hub has no icon for gets the link icon', () => {
    expect(
      decideOpenTarget({ subject: { kind: 'app-target', app: 'agenda', target: 'visit:42' } }),
    ).toEqual({ app: 'agenda', target: 'visit:42', icon: 'external-link' })
  })

  it('a target that is not <kind>:<value> gives no destination', () => {
    expect(
      decideOpenTarget({ subject: { kind: 'app-target', app: 'agenda', target: 'visit' } }),
    ).toBeUndefined()
  })
})
