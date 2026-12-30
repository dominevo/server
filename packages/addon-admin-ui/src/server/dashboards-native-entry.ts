/**
 * Reads the built phone app off the disk. On its own, so `dashboards-app.ts` stays free of Node and
 * can be read by the specs of the web page.
 */
import type { AppPluginEntry } from '@dominevo/types'
import { readAppEntry } from '@dominevo/types/node'
import { DASHBOARDS_NATIVE_HOST_API } from './dashboards-app'

/** The builds of the package, `null` while the bundle is not built. */
export const readDashboardsNativeEntry = (packageDir: string): AppPluginEntry | null =>
  readAppEntry(packageDir, 'dist/rn-app', DASHBOARDS_NATIVE_HOST_API)
