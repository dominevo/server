import * as UiLibrary from '@dominevo/ui-library'
import * as Sdk from '@dominevo/sdk'
import * as Types from '@dominevo/types'

// Module Federation host globals — `vite.config.ts` skips the
// `@module-federation/vite` host plugin in dev mode (it conflicts with
// Vite's CJS dep prebundler), so `ensureMfHostInit()` (in ui-library)
// has to register the workspace `@dominevo/*` packages against the
// host's already-loaded module instances at runtime. Reading those
// modules through globals avoids re-bundling them inside ui-library
// solely for the federation-runtime registration. The npm-package
// shareds (react, react-dom, @tanstack/*, @trpc/*) are read directly
// via namespace imports inside `mf-runtime-init.ts` — no globals
// needed for those.
//
// Production builds: `@module-federation/vite`'s injected host
// bootstrap auto-registers shared instances; these globals become
// no-ops but stay set as a safety net.
declare global {
  interface Window {
    __dominevoUiLibrary: typeof UiLibrary
    __dominevoSdk: typeof Sdk
    __dominevoTypes: typeof Types
  }
}
window.__dominevoUiLibrary = UiLibrary
window.__dominevoSdk = Sdk
window.__dominevoTypes = Types

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { listenForShellGreeting } from './lib/app-shell-greeting'
import { isSsoCompletePath } from './lib/sso-popup'
import { routerBasename } from './lib/mount'
import { mountSsoComplete } from './pages/SsoComplete'
import './index.css'
import './i18n'
import { bootFrameworkCatalogs } from './i18n/framework-catalogs'

const root = createRoot(document.getElementById('root')!)
// A popup SSO return (D791) never boots the app: the completion page reads its
// fragment, hands the outcome back and closes.
if (isSsoCompletePath(window.location.pathname, routerBasename())) {
  mountSsoComplete(root)
} else {
  // Before anything is awaited: the shell speaks as soon as the document has loaded.
  listenForShellGreeting()
  // The framework catalogs of the active language arrive before the first paint
  // (D1112), so a phrase never flashes in English.
  void bootFrameworkCatalogs().then(() => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
}
