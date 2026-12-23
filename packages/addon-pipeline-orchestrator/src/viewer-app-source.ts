/**
 * The Cameras app (id `viewer`) as the shell sees it (`app-source`, D1096). The pipeline
 * orchestrator already serves the viewer web SPA (`viewer-ui`), so it also
 * declares the app. The viewer's own tabs (cameras, grids, library,
 * notifications) stay in its bottom bar or rail and are not published: its nav
 * is empty.
 */
import type { AppDeclaration, IAppSourceProvider } from '@dominevo/types'

export const VIEWER_APP_ID = 'viewer'

export function buildViewerApp(): AppDeclaration {
  return {
    id: VIEWER_APP_ID,
    label: { key: 'apps.viewer', fallback: 'Cameras' },
    icon: { kind: 'image', asset: 'assets/viewer/app-icon.svg' },
    order: 10,
    entry: { kind: 'web', path: '/viewer/dominevo/', auth: 'session-cookie' },
    reach: { kind: 'hub' },
    adminOnly: false,
    /** `camera:<deviceId>[@<epochMs>]` (planning#1441). */
    acceptsTargets: ['camera'],
    nav: [],
    takesSharedSearch: true,
    settings: { label: { key: 'apps.viewer.settings', fallback: 'Settings' }, path: '/settings' },
  }
}

export function createViewerAppSourceProvider(): IAppSourceProvider {
  return { listApps: async () => [buildViewerApp()] }
}
