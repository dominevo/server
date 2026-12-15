/**
 * Entry of the Zigbee2MQTT addon's React Native plugin (planning#909). The viewer evaluates the built
 * bundle and mounts `default` as the app's root; `hostApi` names the host contract the bundle was
 * built against (viewer-kit 2).
 */
import { Z2mPluginApp } from './Z2mPluginApp.js'

export const hostApi = 13
export default Z2mPluginApp
