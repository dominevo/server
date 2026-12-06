/**
 * The ESPHome Builder as an app in the shell drawer (`app-source`, D1096, D1134): the builder's own
 * web interface, served by this addon's data plane under the hub session. Admin only: it edits the
 * YAML of every board and compiles and flashes firmware.
 */
import type { AppDeclaration, IAppSourceProvider } from '@dominevo/types'
import { BUILDER_MOUNT_PREFIX } from './builder/builder-args.js'

export const ESPHOME_BUILDER_APP_ID = 'esphome-builder'

export function buildEsphomeBuilderApp(): AppDeclaration {
  return {
    id: ESPHOME_BUILDER_APP_ID,
    label: { key: 'provider-esphome:apps.esphomeBuilder', fallback: 'ESPHome Builder' },
    icon: { kind: 'image', asset: 'assets/icon.png' },
    order: 33,
    entry: { kind: 'web', path: `${BUILDER_MOUNT_PREFIX}/`, auth: 'session-cookie' },
    reach: { kind: 'hub' },
    adminOnly: true,
    nav: [],
    takesSharedSearch: false,
    settings: null,
  }
}

export function createEsphomeBuilderAppSource(): IAppSourceProvider {
  return { listApps: async () => [buildEsphomeBuilderApp()] }
}
