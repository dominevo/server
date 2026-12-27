/**
 * The dashboards app, mounted twice: `/dashboard` has the whole window (a wall tablet, and the
 * Dashboard app of the viewer: `server/dashboards-app.ts`), `/dashboards`
 * is a page of the admin UI. Both want a login; there is no link that opens one without. The port is
 * given once, above the router (`App.tsx`): a save goes on when a person changes page.
 */
import { cn } from '@dominevo/ui-library'
import { lazy, type ReactNode, Suspense } from 'react'
import { Outlet, Route } from 'react-router-dom'
import { DisplayPaletteGate } from '../components/pipeline/display-palette-gate'
import { ConnectionBanner } from '../components/system/ConnectionBanner'
import { useAppShell } from '../hooks/useAppShell'
import { useApplyUiLanguage } from '../hooks/useOwnLanguage'
import { ShellContentBoundary } from '../layouts/AddonPageFrame'
import { ProtectedRoute } from '../layouts/ProtectedRoute'
import { isEmbeddedByViewer } from '../lib/viewer-embed'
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
    <Suspense fallback={<LoadingPage />}>
      <DashboardPage base={base} />
    </Suspense>
  )
}

function StandaloneFrame(): ReactNode {
  useApplyUiLanguage()
  useAppShell()
  // Inside the viewer the shell draws its strip above the page and has spent the top inset.
  const embedded = isEmbeddedByViewer()
  return (
    <div
      className={cn(
        'flex h-dvh flex-col bg-background pb-[env(safe-area-inset-bottom)]',
        !embedded && 'pt-[env(safe-area-inset-top)]',
      )}
    >
      <ConnectionBanner ownRow />
      <main className="relative min-h-0 flex-1 overflow-auto overscroll-contain">
        <DisplayPaletteGate>
          <ShellContentBoundary resetKey="dashboards">
            <Outlet />
          </ShellContentBoundary>
        </DisplayPaletteGate>
      </main>
    </div>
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
