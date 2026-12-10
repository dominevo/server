/**
 * BackupDataFolderPicker — "Optional extras" of the "Back up now" dialog: the
 * addon folders a manifest declared `optional`, unchecked by default. Renders
 * nothing when the hub declares none (no empty heading). The sum of the ticked
 * sizes is shown because the `addons-data` location total does not carry them.
 */
import { FormField, SelectorInlineList, type SelectorOption } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { useSelectorLabels } from '../../lib/use-selector-labels'
import { formatBytes } from '../../lib/format-size'
import type { OptionalDataFolder } from './backup-data-folders'

export interface BackupDataFolderPickerProps {
  readonly folders: readonly OptionalDataFolder[]
  readonly checked: ReadonlySet<string>
  readonly onChange: (next: ReadonlySet<string>) => void
  readonly extrasBytes: number
  /** addonId → display name; an addon missing here (or a pending query) shows its id. */
  readonly addonNames?: ReadonlyMap<string, string>
  readonly disabled?: boolean
}

export function BackupDataFolderPicker({
  folders,
  checked,
  onChange,
  extrasBytes,
  addonNames,
  disabled = false,
}: BackupDataFolderPickerProps) {
  const { t } = useTranslation()
  const labels = useSelectorLabels()
  if (folders.length === 0) return null

  const options: readonly SelectorOption[] = folders.map((folder) => ({
    value: folder.id,
    label: folder.label,
    detail: addonNames?.get(folder.addonId) ?? folder.addonId,
    disabled,
  }))
  const sizes = new Map(folders.map((folder) => [folder.id, folder.sizeBytes]))

  return (
    <div className="pt-4" data-testid="backup-now-extras">
      <FormField
        label={t('backup.backupNowDialog.optionalExtras', 'Optional extras')}
        description={t(
          'backup.backupNowDialog.optionalExtrasHint',
          'Addon folders that are left out of a backup unless you tick them.',
        )}
      >
        <div className="rounded border border-border bg-background">
          <SelectorInlineList
            kind="multi"
            label={t('backup.backupNowDialog.optionalExtras', 'Optional extras')}
            options={options}
            value={[...checked]}
            onChange={(next) => onChange(new Set(next))}
            searchable={false}
            emptyMessage={t('selector.noOptions')}
            labels={labels}
            renderOption={(option) => (
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0">
                  <span className="block truncate text-foreground">{option.label}</span>
                  <span className="block truncate text-caption text-foreground-subtle">
                    {option.detail}
                  </span>
                </span>
                <span className="shrink-0 text-foreground-muted">
                  {formatBytes(sizes.get(option.value) ?? 0)}
                </span>
              </span>
            )}
          />
        </div>
      </FormField>
      {extrasBytes > 0 && (
        <p className="pt-2 text-xs text-foreground-muted" data-testid="backup-now-extras-total">
          {t('backup.backupNowDialog.extrasAdd', 'The extras add about {{size}} to this backup.', {
            size: formatBytes(extrasBytes),
          })}
        </p>
      )}
    </div>
  )
}
