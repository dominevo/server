/**
 * The media library as an app in the shell drawer (`app-source`, D1096): the addon's own React
 * Native plugin (`rn-app/`), run inside the viewer. The `media.library` feature gates every cap
 * method behind app root `app:media`, so a user without it opens the app and is answered
 * "not allowed" rather than shown a library.
 */
import type { AppDeclaration, AppPluginEntry } from '@dominevo/types'

export const APP_ID = 'media'
/** The host API the plugin bundle is built against (`hostApi` of its `index.tsx`). */
export const PLUGIN_HOST_API = 13

/**
 * The Media app. `entry` names the builds of the package (`readAppEntry`); a checkout whose bundle is
 * not built (`null`) falls back to the viewer's native `/media` route, so the app is never absent.
 */
export function buildApp(entry: AppPluginEntry | null): AppDeclaration {
  return {
    id: APP_ID,
    label: { key: 'media-library:apps.media', fallback: 'Media' },
    icon: { kind: 'image', asset: 'assets/app-icon.svg' },
    /** Drawer order: Viewer (10), Media, Admin (20), then the rest. */
    order: 15,
    entry: entry ?? { kind: 'native', route: '/media' },
    /**
     * A title, by its library id (`item:<id>`): `landingPath` turns it into the title's page.
     * `folder:<id>` is that title's Folder page (administrators). `home` is the app itself, for a
     * notification that is about no single page.
     */
    acceptsTargets: ['item', 'folder', 'home'],
    reach: { kind: 'hub' },
    adminOnly: false,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}
