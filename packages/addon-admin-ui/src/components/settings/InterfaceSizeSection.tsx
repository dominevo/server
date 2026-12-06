/**
 * "Interface size" on Settings → Your settings: Compact, Default or Large.
 * Stored as the account preference `admin.interface`, so every device the user
 * signs in on draws the same size; it scales the root font size (the type
 * scale and everything in rem follow). Same shape as `UnitsSection`.
 */
import { useState, type ReactElement } from 'react'
import { Type } from 'lucide-react'
import {
  ErrorBox,
  isInterfaceSize,
  Select,
  SectionCard,
  SettingRow,
  SettingRows,
  useAccountInterfaceSize,
  type InterfaceSize,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'

export function InterfaceSizeSection(): ReactElement {
  const { t } = useTranslation()
  const prefs = useAccountInterfaceSize()
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  // save-discard: an account preference like Units — one control, applied at once, read back from the server.
  const save = (size: InterfaceSize): void => {
    setSaving(true)
    setFailure(null)
    prefs
      .update(size)
      .catch((err: unknown) => setFailure(err instanceof Error ? err.message : String(err)))
      .finally(() => setSaving(false))
  }

  const locked = prefs.status !== 'ok' || !prefs.writable || saving
  const label = t('systemPage.myAccess.interface.size', 'Size')

  return (
    <SectionCard
      headingId="settings-interface-size"
      title={t('systemPage.myAccess.interface.title', 'Interface size')}
      icon={Type}
      testId="settings-interface-size"
    >
      <div className="space-y-2 p-3">
        <p className="max-w-prose text-xs text-foreground-subtle">
          {t(
            'systemPage.myAccess.interface.description',
            'How large text and controls are drawn for you, on every device you sign in on. Large screens already scale up by themselves; this adds to that.',
          )}
        </p>
        {prefs.status === 'error' && (
          <ErrorBox
            message={t(
              'systemPage.myAccess.interface.loadError',
              'Your interface size could not be read.',
            )}
          />
        )}
        {prefs.status === 'ok' && !prefs.writable && (
          <ErrorBox
            message={t(
              'systemPage.myAccess.interface.unreadable',
              'The saved interface size is in a format this version cannot read, so it is left untouched.',
            )}
          />
        )}
        {failure !== null && <ErrorBox message={failure} />}
        <SettingRows>
          <SettingRow label={label}>
            <Select
              aria-label={label}
              value={prefs.value}
              disabled={locked}
              onChange={(e) => {
                const next = e.target.value
                if (isInterfaceSize(next)) save(next)
              }}
              options={[
                { value: 'compact', label: t('systemPage.myAccess.interface.compact', 'Compact') },
                { value: 'default', label: t('systemPage.myAccess.interface.default', 'Default') },
                { value: 'large', label: t('systemPage.myAccess.interface.large', 'Large') },
              ]}
            />
          </SettingRow>
        </SettingRows>
      </div>
    </SectionCard>
  )
}
