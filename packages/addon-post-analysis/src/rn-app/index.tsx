/**
 * Entry of the Notifications rn-plugin: the host loads this bundle, checks `hostApi` and mounts the
 * default export. Only the host's modules are imported; the hub is reached through the kit's cap client.
 */
import { NcPluginApp } from './NcPluginApp.js'

/** 24: the inbox and the groups use the kit's `FilterChip`, `ActionSheet`, `ErrorState`, `SheetIconButton`, `SegmentedControl`, `TextField` and `SwatchGrid` (planning#1426); an older viewer does not load this bundle. */
export const hostApi = 24
export default NcPluginApp
