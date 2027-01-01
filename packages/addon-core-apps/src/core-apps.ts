import { CALENDARS_VIEW_FEATURE } from '@dominevo/types'

/**
 * One core app this addon ships. The declaration the viewer lists is derived from it
 * (`buildCoreApps`); the bundle is `src/apps/<id>/index.tsx`, built into `dist/rn-app/<id>/`.
 *
 * `ready` is THE switch: an app is declared to users only while it is `true` and its bundle is built.
 * The Viewer flips it in the same change that replaces the placeholder entry with the real screens.
 */
export interface CoreAppSpec {
  /** The app id; also the bundle directory and the icon's file name (`assets/<id>-icon.svg`). */
  readonly id: 'intercom' | 'calendar'
  readonly ready: boolean
  /** The host API the bundle is built against: equal to the `hostApi` its entry file exports. */
  readonly hostApi: number
  readonly label: { readonly key: string; readonly fallback: string }
  /** Drawer order: Viewer (10), Media (15), Intercom, Calendar, Admin (20). */
  readonly order: number
  readonly requiresFeature?: string
  /** What an app link can name: `day:YYYY-MM-DD` and `event:<eventId>` for the calendar. */
  readonly acceptsTargets?: readonly string[]
}

export const CORE_APPS: readonly CoreAppSpec[] = [
  {
    id: 'intercom',
    ready: true,
    hostApi: 25,
    label: { key: 'server:apps.intercom', fallback: 'Intercom' },
    order: 18,
  },
  {
    id: 'calendar',
    ready: true,
    hostApi: 25,
    label: { key: 'server:apps.calendar', fallback: 'Calendar' },
    order: 19,
    requiresFeature: CALENDARS_VIEW_FEATURE,
    acceptsTargets: ['day', 'event', 'weather'],
  },
]
