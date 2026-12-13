/**
 * The Admin app's rn-plugin entry (planning#1178). The viewer evaluates this bundle and renders the
 * default export; `hostApi` is the lowest kit version the bundle needs (the admin surfaces: StatTile,
 * StatusPill, KeyValueCard, SegmentedTabs, JobProgress).
 */
import { AdminApp } from './AdminApp.js'

export const hostApi = 5
export default AdminApp
