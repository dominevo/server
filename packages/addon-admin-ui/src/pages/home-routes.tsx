/**
 * Home's routes, in one fragment: `/home` is its address and `/` (the index)
 * renders it too. The index no longer goes through a "last location" restore:
 * opening the app lands on Home, and a deep link still opens its own page.
 */
import { lazy, Suspense } from 'react'
import { Route } from 'react-router-dom'
import { Skeleton } from '@dominevo/ui-library'

const HomePage = lazy(() => import('./Home').then((m) => ({ default: m.HomePage })))

function HomeElement() {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-8 w-48" />}>
      <HomePage />
    </Suspense>
  )
}

export const HOME_ROUTES = (
  <>
    <Route index element={<HomeElement />} />
    <Route path="/home" element={<HomeElement />} />
  </>
)
