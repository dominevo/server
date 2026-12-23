/**
 * open-target: where the phone's "open in app" button goes (planning#1441).
 *
 * A push carries `open: {app, target, icon?} | {url, icon?}` beside `tap`. `app` is the id
 * `apps.listApps` returns (never an addon id), `target` is `<kind>:<value>` for the app to parse,
 * and `icon` is a catalog icon key the hub picks per destination so the phone maps nothing by hand.
 * `decideOpenTarget` is the ONE place that picks the destination; the dispatcher and the external
 * group post both ask it. `tap` stays for apps that do not read `open`.
 */
import { z } from 'zod'
import type { IconKey } from '../device/icon-catalog.js'
import { isDeliveryRef } from './delivery-ref.js'

/** The app ids a destination names (`apps.listApps`). */
export const OPEN_APP_VIEWER = 'viewer'
export const OPEN_APP_MEDIA = 'media'
export const OPEN_APP_CALENDAR = 'calendar'
export const OPEN_APP_NOTIFICATIONS = 'notifications'

/** A landing target: `<kind>:<value>`, the shape an app's `acceptsTargets` kinds are matched against. */
const OpenTargetSchema = z.string().regex(/^[a-z][a-z0-9-]*:.+$/)

export const NotificationOpenSchema = z.union([
  z.object({
    app: z.string().min(1),
    target: OpenTargetSchema,
    icon: z.string().optional(),
  }),
  z.object({ url: z.string().min(1), icon: z.string().optional() }),
])
export type NotificationOpen = z.infer<typeof NotificationOpenSchema>

/** What the notification is about, as far as a destination goes. */
export type OpenSubject =
  | { readonly kind: 'camera'; readonly deviceId: number; readonly atMs?: number }
  | { readonly kind: 'media-item'; readonly itemId: string }
  | { readonly kind: 'calendar-day'; readonly day: string }
  | { readonly kind: 'calendar-event'; readonly eventId: string }
  /** One notification in the History: named by the opaque `dlv_` reference the phone's push carries. */
  | { readonly kind: 'delivery'; readonly deliveryRef: string }
  /** The admin page a system event taps into. */
  | { readonly kind: 'admin-page'; readonly url: string }
  /** An app screen its own addon named (planning#1504): the app id and a `<kind>:<value>` target. */
  | { readonly kind: 'app-target'; readonly app: string; readonly target: string }
  | { readonly kind: 'none' }

export interface OpenInput {
  /** A click URL a rule authored or an external sender supplied: it wins over every subject. */
  readonly authoredUrl?: string
  readonly subject: OpenSubject
}

const ICON_CAMERA: IconKey = 'camera'
const ICON_MEDIA: IconKey = 'film'
const ICON_CALENDAR: IconKey = 'calendar-days'
const ICON_DELIVERY: IconKey = 'bell'
const ICON_ADMIN: IconKey = 'settings'
const ICON_LINK: IconKey = 'external-link'

/** The icon of the apps the hub knows; an app outside this list gets the link icon. */
const APP_ICONS: ReadonlyMap<string, IconKey> = new Map([
  [OPEN_APP_VIEWER, ICON_CAMERA],
  [OPEN_APP_MEDIA, ICON_MEDIA],
  [OPEN_APP_CALENDAR, ICON_CALENDAR],
  [OPEN_APP_NOTIFICATIONS, ICON_DELIVERY],
])

function appTarget(
  app: string,
  target: string,
  icon: IconKey,
): Extract<NotificationOpen, { app: string }> {
  return { app, target, icon }
}

/** Only a web link may be opened by the phone: anything else leaves `tap` to do what it does today. */
export function isOpenableUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/** The destination, or `undefined` when there is none (the button then does what `tap` does). */
export function decideOpenTarget(input: OpenInput): NotificationOpen | undefined {
  if (input.authoredUrl !== undefined && input.authoredUrl.length > 0) {
    // An authored link that is not a web link has no `open`, and no other destination replaces it.
    return isOpenableUrl(input.authoredUrl)
      ? { url: input.authoredUrl, icon: ICON_LINK }
      : undefined
  }
  const { subject } = input
  switch (subject.kind) {
    case 'camera': {
      if (!Number.isInteger(subject.deviceId) || subject.deviceId <= 0) return undefined
      const moment = subject.atMs === undefined ? '' : `@${String(subject.atMs)}`
      return appTarget(OPEN_APP_VIEWER, `camera:${String(subject.deviceId)}${moment}`, ICON_CAMERA)
    }
    case 'media-item':
      return appTarget(OPEN_APP_MEDIA, `item:${subject.itemId}`, ICON_MEDIA)
    case 'calendar-day':
      return appTarget(OPEN_APP_CALENDAR, `day:${subject.day}`, ICON_CALENDAR)
    case 'calendar-event':
      return appTarget(OPEN_APP_CALENDAR, `event:${subject.eventId}`, ICON_CALENDAR)
    case 'delivery':
      // Only the opaque reference: an internal outbox or post id never leaves the hub.
      return isDeliveryRef(subject.deliveryRef)
        ? appTarget(OPEN_APP_NOTIFICATIONS, `delivery:${subject.deliveryRef}`, ICON_DELIVERY)
        : undefined
    case 'admin-page':
      return isOpenableUrl(subject.url) ? { url: subject.url, icon: ICON_ADMIN } : undefined
    case 'app-target':
      // The app parses its own target; only the `<kind>:<value>` shape is checked here.
      return subject.app.length > 0 && OpenTargetSchema.safeParse(subject.target).success
        ? appTarget(subject.app, subject.target, APP_ICONS.get(subject.app) ?? ICON_LINK)
        : undefined
    case 'none':
      return undefined
  }
}
