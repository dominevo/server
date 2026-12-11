import { useIsFocused, useNavigation } from '@react-navigation/native'
import * as ViewerKit from '@dominevo/viewer-kit'
import { parseMediaPath, type MediaRoute, type MediaSection } from './media-routes.js'

const { haptics, useKitShellHeader, useKitShellImmersive } = ViewerKit

/** What the plugin's native stack offers a screen (the route map is this app's own, see `media-routes`). */
interface StackNavigation {
  readonly push: (name: MediaRoute['name'], params: MediaRoute['params']) => void
  readonly replace: (name: MediaRoute['name'], params: MediaRoute['params']) => void
  readonly goBack: () => void
  readonly canGoBack: () => boolean
  readonly setParams: (params: { readonly section: MediaSection }) => void
}

export interface MediaNav {
  /** Open a screen by its app path (`/series/<id>?season=2`); an unknown path does nothing. */
  readonly open: (path: string) => void
  /** Replace the current screen (the next episode takes the player's place). */
  readonly replace: (path: string) => void
  /** Switch the section a Browse screen shows, without growing the stack. */
  readonly showSection: (section: MediaSection) => void
  readonly back: () => void
}

export function useMediaNav(): MediaNav {
  const nav = useNavigation<StackNavigation>()
  return {
    open: (path) => {
      const route = parseMediaPath(path)
      if (route === null) return
      haptics.tap()
      nav.push(route.name, route.params)
    },
    replace: (path) => {
      const route = parseMediaPath(path)
      if (route === null) return
      nav.replace(route.name, route.params)
    },
    showSection: (section) => {
      haptics.tap()
      nav.setParams({ section })
    },
    back: () => {
      if (nav.canGoBack()) nav.goBack()
    },
  }
}

/**
 * Declares the shell's top bar for the screen that calls it. The claim is held only while the screen
 * is focused: a screen under another one in the stack must not keep the bar the one above chose.
 */
/** What the host's `useKitShellHeader` takes (the title, subtitle and actions, plus the deprecated `form` / `overlay`). */
type MediaHeaderSpec = NonNullable<Parameters<typeof useKitShellHeader>[0]>

export function useMediaHeader(spec: MediaHeaderSpec): void {
  const focused = useIsFocused()
  useKitShellHeader(focused ? spec : null)
}

/** No shell bars while this focused screen is on top (the player). */
export function useMediaImmersive(on: boolean): void {
  const focused = useIsFocused()
  useKitShellImmersive(on && focused)
}
