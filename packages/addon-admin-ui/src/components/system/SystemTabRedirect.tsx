/**
 * A former standalone System page's route: lands on its tab of the Diagnostics
 * page, keeping the query the old link carried.
 */
import { Navigate, useLocation } from 'react-router-dom'
import { type DiagnosticsTab, diagnosticsTabHref } from '../../lib/system-page-url'

export function SystemTabRedirect({ tab }: { readonly tab: DiagnosticsTab }) {
  const { search, hash } = useLocation()
  return <Navigate to={`${diagnosticsTabHref(tab, search)}${hash}`} replace />
}
