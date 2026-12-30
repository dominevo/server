import {
  ALL_DEVICE_SETTINGS,
  CONTAINER_FORM_KEY,
  DEVICE_FORM_OWN_KINDS,
  DEVICE_FORM_STAY_REASONS,
  DEVICE_REFERENCE_KINDS,
  type DeviceForm,
  type DeviceFormStay,
} from '@dominevo/types'
import { useAddonsList } from '@dominevo/ui-library'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { addonDisplayNames } from '../../backup/backup-data-folders'

export interface FormNames {
  /** What a form is called; the container is said by what it does. */
  readonly formName: (form: Pick<DeviceForm, 'key' | 'label'>) => string
  readonly addonName: (addonId: string) => string
  /** The addon a sentence is about; one whose name is not known is said as that, never by its id. */
  readonly ownerName: (addonId: string | undefined) => string
  /** What kind of thing names the device. A setting of the device's own integration is its own kind. */
  readonly kindName: (kind: string, owner: string) => string
  /** A setting the device's own integration keeps on it, not something that names it. */
  readonly isSetting: (kind: string, owner: string) => boolean
  /** Its name; for a setting its key, and for settings nobody could name what they are. */
  readonly refName: (ref: Pick<DeviceFormStay, 'kind' | 'owner' | 'refId' | 'label'>) => string
  readonly stayReason: (reason: DeviceFormStay['reason']) => string
}

/** The words the choice, the preview and what was left behind share. */
export function useFormNames(integration: string): FormNames {
  const { t } = useTranslation()
  const addons = useAddonsList(undefined, { staleTime: 60_000 })
  return useMemo(() => {
    const names = addonDisplayNames(addons.data)
    const isSetting = (kind: string, owner: string): boolean =>
      kind === 'device-link' && owner === integration
    return {
      isSetting,
      refName: (ref) => {
        if (!isSetting(ref.kind, ref.owner)) return ref.label
        return ref.refId === ALL_DEVICE_SETTINGS ? t('device.forms.allSettings') : ref.refId
      },
      formName: (form) =>
        form.key === CONTAINER_FORM_KEY ? t('device.forms.container') : form.label,
      addonName: (addonId) => names.get(addonId) ?? addonId,
      ownerName: (addonId) => names.get(addonId ?? '') ?? t('device.forms.someAddon'),
      kindName: (kind, owner) => {
        if (isSetting(kind, owner)) return t('device.forms.kind.setting')
        const known = [...DEVICE_REFERENCE_KINDS, ...DEVICE_FORM_OWN_KINDS].some((k) => k === kind)
        return known ? t(`device.forms.kind.${kind}`) : kind
      },
      stayReason: (reason) =>
        DEVICE_FORM_STAY_REASONS.includes(reason) ? t(`device.forms.stay.${reason}`) : reason,
    }
  }, [addons.data, integration, t])
}
