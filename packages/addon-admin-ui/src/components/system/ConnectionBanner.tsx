/**
 * What is wrong with the connection, at the top of the page; nothing while it is fine. Severity
 * mirrors the verified condition: danger only when the hub itself failed the hub-only probe or the
 * session expired; warning when the hub is alive but the live socket dropped (typically a degraded
 * cluster node slowing the hub).
 */
import { Button, cn } from '@dominevo/ui-library'
import { Activity, Loader2, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/auth-context'
import { useConnectionHealth } from '../../hooks/useConnectionHealth'
import { describeConnectionHealth } from '../../lib/connection-health'

export interface ConnectionBannerProps {
  /** Takes its own row above the page, for one with controls at its top; else it lies over the page. */
  readonly ownRow?: boolean
}

export function ConnectionBanner({ ownRow = false }: ConnectionBannerProps): ReactNode {
  const { t } = useTranslation()
  const { logout } = useAuth()
  const banner = describeConnectionHealth(useConnectionHealth())
  if (banner === null) return null
  const danger = banner.severity === 'danger'
  const Icon = danger ? WifiOff : Activity
  return (
    <div
      role="status"
      className={cn(
        'flex justify-center',
        ownRow
          ? 'shrink-0 bg-background'
          : 'pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-50',
      )}
    >
      <div
        className={`pointer-events-auto flex items-center justify-center gap-2 rounded-b-md px-3 py-2 text-label font-medium shadow-lg ${
          danger
            ? 'bg-danger text-white'
            : 'bg-surface text-warning border border-t-0 border-warning/30'
        }`}
      >
        <Icon className="h-3.5 w-3.5" />
        <span>{t(banner.i18nKey, { defaultValue: banner.message, ...banner.i18nParams })}</span>
        {banner.action === 'sign-in' && (
          <Button
            variant="unstyled"
            onClick={() => logout()}
            className="ml-2 rounded border border-white/40 px-2 py-0.5 text-caption font-semibold hover:bg-white/10"
          >
            {t('connection.signIn', 'Sign in')}
          </Button>
        )}
        {banner.showSpinner && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      </div>
    </div>
  )
}
