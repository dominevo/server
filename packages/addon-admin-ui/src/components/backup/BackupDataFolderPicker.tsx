/**
 * BackupDataFolderPicker — "Optional extras" of the "Back up now" dialog: the
 * addon folders a manifest declared `optional`, unchecked by default. Renders
 * nothing when the hub declares none (no empty heading). The sum of the ticked
 * sizes is shown because the `addons-data` location total does not carry them.
 */
import { Checkbox, FormField } from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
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
  if (folders.length === 0) return null

  const toggle = (id: string): void => {
    const next = new Set(checked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange(next)
  }

  return (
    <div className="pt-4" data-testid="backup-now-extras">
      <FormField
        label={t('backup.backupNowDialog.optionalExtras', 'Optional extras')}
        description={t(
          'backup.backupNowDialog.optionalExtrasHint',
          'Addon folders that are left out of a backup unless you tick them.',
        )}
      >
        <div className="divide-y divide-border rounded border border-border bg-background">
          {folders.map((folder) => (
            <label
              key={folder.id}
              className={`flex items-start gap-2 px-3 py-2 text-xs ${disabled ? 'opacity-60' : 'cursor-pointer hover:bg-primary/5'}`}
            >
              <Checkbox
                checked={checked.has(folder.id)}
                disabled={disabled}
                onChange={() => toggle(folder.id)}
                data-testid={`backup-now-extra-${folder.id}`}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-foreground">{folder.label}</span>
                <span className="block text-caption text-foreground-subtle">
                  {addonNames?.get(folder.addonId) ?? folder.addonId}
                </span>
              </span>
              <span className="shrink-0 text-foreground-muted">
                {formatBytes(folder.sizeBytes)}
              </span>
            </label>
          ))}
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
