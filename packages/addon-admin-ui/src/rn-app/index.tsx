/**
 * Entry of the dashboards' React Native app (planning#1696). The viewer evaluates the built bundle and
 * mounts `default` as the app's root; `hostApi` names the host contract it was built against (37: the
 * connection to the hub, the live devices and the controls an app draws itself).
 */
import { DashboardsApp } from './DashboardsApp'

export const hostApi = 37
export default DashboardsApp
