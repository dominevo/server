/**
 * The Chat app as a drawer entry (`app-source`, D1096; planning#1563): this addon's own React Native plugin, run inside
 * the viewer.
 *
 * {@link CHAT_APP_READY} is THE switch. While it is `false` the hub declares nothing, so nobody sees an app that
 * cannot answer yet. It turns `true` in the change that ships the hub's half of the chat.
 */
import { AI_ASSIST_FEATURE, type AppDeclaration } from '@dominevo/types'
import { PLUGIN_NATIVE_ASSET, PLUGIN_WEB_ASSET } from './plugin-version.js'

export const CHAT_APP_READY: boolean = false

/** Equal to the `hostApi` the bundle's entry file exports: the first host whose assistant always has `chat`. */
export const CHAT_HOST_API = 29

/** `version`: the cache key of the built bundle, `null` when it is not built. */
export function buildChatApps(ready: boolean, version: string | null): readonly AppDeclaration[] {
  if (!ready || version === null) return []
  return [
    {
      id: 'chat',
      label: { key: 'ai:apps.chat', fallback: 'Chat' },
      icon: { kind: 'image', asset: 'assets/chat-icon.svg' },
      order: 35,
      entry: {
        kind: 'rn-plugin',
        native: PLUGIN_NATIVE_ASSET,
        web: PLUGIN_WEB_ASSET,
        hostApi: CHAT_HOST_API,
        version,
      },
      reach: { kind: 'hub' },
      adminOnly: false,
      requiresFeature: AI_ASSIST_FEATURE,
      nav: [],
      takesSharedSearch: false,
      settings: null,
    },
  ]
}
