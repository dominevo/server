/**
 * Entry of the Net tools rn-plugin: the host loads this bundle, checks `hostApi` and mounts the default
 * export. Only the host's modules are imported; the hub is reached through the kit's cap client.
 */
import { NetPluginApp } from './NetPluginApp.js'

export const hostApi = 4
export default NetPluginApp
