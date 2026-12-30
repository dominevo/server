/** The port the app runs on: the hub this page is signed in to. */
import { getSystem } from '../../lib/backend'
import { createHubPort } from '../data/hub-port'
import type { DashboardsPort } from '../data/port'
import { sendNow } from './send-now'

export const appPort: DashboardsPort = createHubPort(() => getSystem().trpcClient, sendNow)
