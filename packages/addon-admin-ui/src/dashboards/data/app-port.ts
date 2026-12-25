/** The port the app runs on: the hub this page is signed in to. */
import { getSystem } from '../../lib/backend'
import { createHubPort } from './hub-port'
import type { DashboardsPort } from './port'

export const appPort: DashboardsPort = createHubPort(() => getSystem().trpcClient)
