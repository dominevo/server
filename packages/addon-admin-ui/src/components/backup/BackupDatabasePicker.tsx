/**
 * BackupDatabasePicker — "What to back up": a multi-select of the database
 * files a hub can carry, shared by the schedule editor and the "Back up now"
 * dialog. A database that does not exist on this hub yet is shown disabled
 * with a hint, never hidden; one the owner could not be asked about stays
 * selectable (unknown is not absent).
 */

import type { DataStoreDatabase } from '@dominevo/types'
import {
  FormField,
  SelectorInlineList,
  useBackupListAvailableDatabases,
  type SelectorOption,
} from '@dominevo/ui-library'
import { useTranslation } from 'react-i18next'
import { useSelectorLabels } from '../../lib/use-selector-labels'
import {
  type AvailableDatabases,
  BACKUP_DATABASE_IDS,
  databaseDescription,
  databaseLabel,
  databasePresence,
  isDatabaseDisabled,
  isSnapshotsOnly,
  notCreatedHint,
  orderedSelection,
} from './backup-databases'

export interface BackupDatabasePickerProps {
  readonly selected: ReadonlySet<DataStoreDatabase>
  readonly onChange: (next: ReadonlySet<DataStoreDatabase>) => void
  readonly disabled?: boolean
  readonly testId?: string
}

export function BackupDatabasePicker({
  selected,
  onChange,
  disabled = false,
  testId = 'backup-databases',
}: BackupDatabasePickerProps) {
  const { t } = useTranslation()
  const labels = useSelectorLabels()
  const query = useBackupListAvailableDatabases()
  const available: AvailableDatabases | undefined = query.data
  const snapshotsOnly = selected.size > 0 && isSnapshotsOnly(orderedSelection(selected))
  const hint =
    selected.size === 0
      ? 'Pick at least one.'
      : snapshotsOnly
        ? 'Snapshots only: configuration and files are not part of this backup.'
        : null

  const options: readonly SelectorOption[] = BACKUP_DATABASE_IDS.map((id) => ({
    value: id,
    label: databaseLabel(id),
    detail:
      databasePresence(id, available) === 'absent' ? notCreatedHint() : databaseDescription(id),
    disabled: disabled || isDatabaseDisabled(id, available, selected),
  }))
  const isDatabaseId = (value: string): value is DataStoreDatabase =>
    BACKUP_DATABASE_IDS.some((id) => id === value)

  return (
    <FormField
      label={t('backup.backupDatabasePicker.whatToBackUp', 'What to back up')}
      required
      {...(hint !== null ? { description: hint } : {})}
    >
      <div className="rounded border border-border bg-background" data-testid={testId}>
        <SelectorInlineList
          kind="multi"
          label={t('backup.backupDatabasePicker.whatToBackUp', 'What to back up')}
          options={options}
          value={[...selected]}
          onChange={(next) => onChange(new Set(next.filter(isDatabaseId)))}
          searchable={false}
          emptyMessage={t('selector.noOptions')}
          labels={labels}
        />
      </div>
    </FormField>
  )
}
