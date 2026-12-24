/**
 * The dashboards app, mounted twice: `/dashboard` has the whole window (a wall tablet), `/dashboards`
 * is a page of the admin UI. Both want a login; there is no link that opens one without.
 */
import { lazy, type ReactNode, Suspense } from 'react'
import { Outlet, Route } from 'react-router-dom'
import { DisplayPaletteGate } from '../components/pipeline/display-palette-gate'
import { useAppShell } from '../hooks/useAppShell'
import { useApplyUiLanguage } from '../hooks/useOwnLanguage'
import { ShellContentBoundary } from '../layouts/AddonPageFrame'
import { ProtectedRoute } from '../layouts/ProtectedRoute'
import { appPort } from './data/app-port'
import { DashboardsPortContext } from './data/use-dashboards'
import type { DashboardBase } from './view/dashboard-path'
import { LoadingPage } from './view/states'

const DashboardPage = lazy(() =>
  import('./view/DashboardPage').then((m) => ({ default: m.DashboardPage })),
)

interface DashboardsAppProps {
  readonly base: DashboardBase
}

function DashboardsApp({ base }: DashboardsAppProps): ReactNode {
  return (
    <DashboardsPortContext.Provider value={appPort}>
      <Suspense fallback={<LoadingPage />}>
        <DashboardPage base={base} />
      </Suspense>
    </DashboardsPortContext.Provider>
  )
}

function StandaloneFrame(): ReactNode {
  useApplyUiLanguage()
  useAppShell()
  return (
    <main className="relative h-dvh overflow-auto overscroll-contain bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
      <DisplayPaletteGate>
        <ShellContentBoundary resetKey="dashboards">
          <Outlet />
        </ShellContentBoundary>
      </DisplayPaletteGate>
    </main>
  )
}

/** Outside the admin layout. */
export const standaloneDashboardRoutes = (
  <Route
    element={
      <ProtectedRoute>
        <StandaloneFrame />
      </ProtectedRoute>
    }
  >
    <Route path="/dashboard/:id?/:pageId?" element={<DashboardsApp base="/dashboard" />} />
  </Route>
)

/** Inside the admin layout, which has asked for the login. */
export const adminDashboardRoutes = (
  <Route path="/dashboards/:id?/:pageId?" element={<DashboardsApp base="/dashboards" />} />
)
