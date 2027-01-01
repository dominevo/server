/**
 * The Calendar as an app in the shell drawer (`app-source`, D1096): the native calendar screen in the
 * viewer. Its read methods are gated on the `calendars.view` feature (planning#921), so the app is
 * offered only to a user who holds it (an administrator always does).
 */
import {
  CALENDARS_VIEW_FEATURE,
  type AppDeclaration,
  type IAppSourceProvider,
} from '@dominevo/types'

export const CALENDAR_APP_ID = 'calendar'

/** Served by the hub at `/api/addon-assets/calendars/<asset>` from the system package. */
const CALENDAR_ICON_ASSET = 'assets/calendars/app-icon.svg'

export function buildCalendarApp(): AppDeclaration {
  return {
    id: CALENDAR_APP_ID,
    label: { key: 'server:apps.calendar', fallback: 'Calendar' },
    icon: { kind: 'image', asset: CALENDAR_ICON_ASSET },
    /** Drawer order: Viewer (10), Media (15), Intercom (18), Calendar, Admin (20). */
    order: 19,
    entry: { kind: 'native', route: '/calendar' },
    reach: { kind: 'hub' },
    adminOnly: false,
    requiresFeature: CALENDARS_VIEW_FEATURE,
    /** `day:YYYY-MM-DD`, `event:<eventId>` and `weather:<placeId>`. */
    acceptsTargets: ['day', 'event', 'weather'],
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}

export function createCalendarAppSource(): IAppSourceProvider {
  return { listApps: async () => [buildCalendarApp()] }
}
