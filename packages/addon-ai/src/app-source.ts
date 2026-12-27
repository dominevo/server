/**
 * The Chat app as a drawer entry (`app-source`, D1096; planning#1563): this addon's own React Native plugin, run inside
 * the viewer.
 *
 * {@link CHAT_APP_READY} is THE switch: `false` declares nothing. The app needs a viewer whose shell lets apps use the
 * assistant (`ASSISTANT_PAGE_LISTED` there): on an older one it says to everybody that no assistant can answer.
 */
import {
  AI_ASSIST_FEATURE,
  type AppDeclaration,
  type AppPluginEntry,
  type IAppSourceProvider,
} from '@dominevo/types'

export const CHAT_APP_READY: boolean = true

/** Equal to the `hostApi` the bundle's entry file exports: the first host whose assistant always has `chat`. */
export const CHAT_HOST_API = 29

/** `entry`: the builds of the package, `null` when there is none. */
export function buildChatApps(
  ready: boolean,
  entry: AppPluginEntry | null,
): readonly AppDeclaration[] {
  if (!ready || entry === null) return []
  return [
    {
      id: 'chat',
      label: { key: 'ai:apps.chat', fallback: 'Chat' },
      icon: { kind: 'image', asset: 'assets/chat-icon.svg' },
      order: 35,
      entry,
      reach: { kind: 'hub' },
      adminOnly: false,
      requiresFeature: AI_ASSIST_FEATURE,
      nav: [],
      takesSharedSearch: false,
      settings: null,
    },
  ]
}

export interface ChatAppSourceDeps {
  readonly ready: boolean
  /** Reads the builds of the package; `null` when there is none. */
  readonly readEntry: () => AppPluginEntry | null
}

/**
 * The `app-source` provider. While the app is off its bundles are not read; once on, they are read once: they change
 * only with a deploy, which starts the addon again. Bundles not built yet are looked for again.
 */
export function createChatAppSource({ ready, readEntry }: ChatAppSourceDeps): IAppSourceProvider {
  let entry: AppPluginEntry | null = null
  return {
    listApps: async () => {
      if (ready) entry ??= readEntry()
      return buildChatApps(ready, entry)
    },
  }
}
