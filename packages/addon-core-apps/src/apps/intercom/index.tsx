/**
 * Entry of the Intercom rn-plugin: the household walkie-talkie, as the screen the viewer had before it moved into a bundle.
 * The host loads the bundle, checks `hostApi` (it must equal `hostApi` of the app's entry in `src/core-apps.ts`) and
 * mounts the default export with `{ appId, initialPath }`.
 *
 * One screen, no stack and no landing target: the host owns the top bar and the system Back, which leaves the app. The
 * native engine, the microphone permission and the audio claim stay in the viewer, behind `useKitWalkie`.
 */
import React from 'react'
import { IntercomScreen } from './IntercomScreen.js'

/** The host API this bundle is built against: equal to the `hostApi` of the intercom entry in `src/core-apps.ts`. */
export const hostApi = 25

/** The props the host mounts a plugin root with (host API doc, "Bundle"): the viewer-kit declares no type for them. */
interface PluginRootProps {
  readonly appId: string
  readonly initialPath: string
}

export default function IntercomApp(_props: PluginRootProps): React.JSX.Element {
  return <IntercomScreen />
}
