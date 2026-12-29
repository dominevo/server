/**
 * Notifications → Settings: the cluster forms of two capabilities, each with this page as its one
 * home (`lib/cluster-settings-claims.ts`).
 *
 * - `notification-rules`: what a notification about several cameras shows (D1321).
 * - `alerts`: the Alert Center's storage and retention. It sends no notification of its own: a
 *   critical or error alert reaches a phone only through a system-event rule (`alert-critical`,
 *   `alert-error`, `alert-critical-resolved`).
 */
import { AddonScopedSettingsForm, TEXT_HINT, useSystem } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { useInvalidateAddonSettings } from '../../hooks/useInvalidateAddonSettings'
import { NOTIFICATION_PICTURES_ADDON_ID, NOTIFICATION_PICTURES_CAP } from './LinkedCamerasSelect'

const ALERT_CENTER_ADDON_ID = 'alert-center'
/** The capability whose cluster form is the alert center's settings. */
const ALERTS_CAP = 'alerts'

export function NotificationSettingsPage() {
  const { t } = useTranslation()
  const system = useSystem()
  // The rule editor names the hub's choice: a save here must reach it.
  const invalidate = useInvalidateAddonSettings()

  return (
    <div className="space-y-6" data-testid="notification-settings">
      <AddonScopedSettingsForm
        trpc={system.trpcClient}
        addonId={NOTIFICATION_PICTURES_ADDON_ID}
        cap={NOTIFICATION_PICTURES_CAP}
        scope="cluster"
        onAfterChange={invalidate}
        bare
      />
      <div className="space-y-3">
        <p className={TEXT_HINT}>
          {t(
            'systemPage.notifications.settingsHint',
            'Alert storage and retention. Alerts are notified only through notification rules on the alert kinds.',
          )}
        </p>
        <AddonScopedSettingsForm
          trpc={system.trpcClient}
          addonId={ALERT_CENTER_ADDON_ID}
          cap={ALERTS_CAP}
          scope="cluster"
          bare
        />
      </div>
    </div>
  )
}
