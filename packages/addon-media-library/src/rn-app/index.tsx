/**
 * Entry of the media library's React Native plugin (planning#908). The viewer evaluates the built
 * bundle and mounts `default` as the app's root; `hostApi` names the host contract the bundle was
 * built against (viewer-kit 13: the Settings screen scrolls in the kit's `KitScreenScroll`).
 */
import { MediaPluginApp } from './MediaPluginApp'

export const hostApi = 13
export default MediaPluginApp
