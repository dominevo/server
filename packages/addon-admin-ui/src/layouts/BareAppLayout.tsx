/**
 * BareAppLayout — an addon page alone, for an app opened from the viewer shell (D1096).
 *
 * No sidebar, no top bar: the page fills the frame and the shell owns the navigation.
 * It keeps the shell bridge (`ready`, `hello`, `navigate`, `theme`, `path`) that
 * `AppLayout` carries on the chrome routes, because the bridge is what makes the frame
 * answer the shell.
 */
import { Suspense } from 'react'
import { Outlet, Route, useLocation } from 'react-router-dom'
import { useApplyUiLanguage } from '../hooks/useOwnLanguage'
import { useAppShell } from '../hooks/useAppShell'
import { DisplayPaletteGate } from '../components/pipeline/display-palette-gate'
import { AddonPageLoader } from './AddonPageLoader'
import { ShellContentBoundary } from './AddonPageFrame'
import { ProtectedRoute } from './ProtectedRoute'

/** The router path of a page shown alone; `/addon/:pagePath` keeps the admin chrome. */
export const BARE_PAGE_ROUTE = '/app/:pagePath'

function BareFallback() {
  return (
    <div className="flex h-full min-h-[50vh] items-center justify-center">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
    </div>
  )
}

export function BareAppLayout() {
  const location = useLocation()
  useApplyUiLanguage()
  // The shell's `search` message is left unhandled: a bare app has no global search, on purpose.
  useAppShell()
  return (
    <main className="relative h-dvh overflow-auto overscroll-contain bg-background">
      {/* Class colours come from the display palette; addon pages paint with it as the chrome pages do. */}
      <DisplayPaletteGate>
        <ShellContentBoundary resetKey={location.pathname}>
          <Suspense fallback={<BareFallback />}>
            <Outlet />
          </Suspense>
        </ShellContentBoundary>
      </DisplayPaletteGate>
    </main>
  )
}

/** The route group App.tsx mounts: the page alone, behind the same admin guard as `/addon/:pagePath`. */
export const bareAppRoutes = (
  <Route element={<BareAppLayout />}>
    <Route
      path={BARE_PAGE_ROUTE}
      element={
        <ProtectedRoute requireAdmin>
          <AddonPageLoader />
        </ProtectedRoute>
      }
    />
  </Route>
)
