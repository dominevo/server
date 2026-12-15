/**
 * Entry of the Notifications rn-plugin: the host loads this bundle, checks `hostApi` and mounts the
 * default export. Only the host's modules are imported; the hub is reached through the kit's cap client.
 */
import { NcPluginApp } from './NcPluginApp.js'

export const hostApi = 13
export default NcPluginApp
