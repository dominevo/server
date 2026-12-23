/**
 * Entry of the Notifications rn-plugin: the host loads this bundle, checks `hostApi` and mounts the
 * default export. Only the host's modules are imported; the hub is reached through the kit's cap client.
 */
import { NcPluginApp } from './NcPluginApp.js'

/** 19: the notification detail shows its files in the kit's `MediaGallery` (planning#1289). */
export const hostApi = 19
export default NcPluginApp
