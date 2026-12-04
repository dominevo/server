/**
 * Entry of the media library's React Native plugin (planning#908). The viewer evaluates the built
 * bundle and mounts `default` as the app's root; `hostApi` names the host contract the bundle was
 * built against (viewer-kit 2).
 */
import { MediaPluginApp } from './MediaPluginApp'

export const hostApi = 2
export default MediaPluginApp
