/**
 * What a rule sends when its device is linked to several cameras (`media.linkedCameras`, D1321).
 * The first choice stores nothing and names what the hub does for the rules that do not choose.
 */
import { type NcLinkedCameraMode, NcLinkedCameraModeSchema } from '@dominevo/types'
import { Select, useAddonSettingsGetScopedSettings } from '@dominevo/ui-library'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { linkedCameraOptions, parseLinkedCameras } from './rule-form-parsers'

/** The cluster form that holds the hub's setting, and its field. */
export const NOTIFICATION_PICTURES_ADDON_ID = 'pipeline-analytics'
export const NOTIFICATION_PICTURES_CAP = 'notification-rules'
const LINKED_CAMERAS_DEFAULT_KEY = 'linkedCamerasDefault'

/** The hub's setting; `undefined` while it is not known, and on a hub that has none. */
function useLinkedCamerasHubDefault(): NcLinkedCameraMode | undefined {
  const { data } = useAddonSettingsGetScopedSettings({
    addonId: NOTIFICATION_PICTURES_ADDON_ID,
    cap: NOTIFICATION_PICTURES_CAP,
    scope: 'cluster',
  })
  const field = data?.sections
    .flatMap((section) => section.fields)
    .find((f) => 'key' in f && f.key === LINKED_CAMERAS_DEFAULT_KEY)
  const known = NcLinkedCameraModeSchema.safeParse(
    field !== undefined && 'value' in field ? field.value : undefined,
  )
  return known.success ? known.data : undefined
}

export interface LinkedCamerasSelectProps {
  readonly value: NcLinkedCameraMode | undefined
  /** `undefined` = as the hub: nothing is stored. */
  readonly onChange: (next: NcLinkedCameraMode | undefined) => void
}

export function LinkedCamerasSelect({ value, onChange }: LinkedCamerasSelectProps) {
  const { t } = useTranslation()
  const helpId = useId()
  const hubDefault = useLinkedCamerasHubDefault()
  return (
    <>
      <label className="block text-caption font-medium text-foreground mb-1">
        {t('system.notificationRules.linkedCameras', 'Linked cameras')}
      </label>
      <Select
        aria-label={t('system.notificationRules.linkedCameras', 'Linked cameras')}
        aria-describedby={helpId}
        value={value ?? ''}
        onChange={(e) => onChange(parseLinkedCameras(e.target.value))}
        options={linkedCameraOptions(hubDefault).map((o) => ({ value: o.value, label: o.label }))}
        data-testid="rule-media-linked-cameras"
      />
      <p id={helpId} className="mt-1 text-caption text-foreground-subtle">
        {t('system.notificationRules.linkedCamerasHelp')}
      </p>
    </>
  )
}
