/**
 * The controls the calendars table adds for imported calendars: "Import file" beside Add (drawn
 * only while a provider serves the `imported-calendar` kind) and "Re-import" on a row of that kind.
 */
import { Button, IconButton } from '@dominevo/ui-library'
import { FileUp, Upload } from 'lucide-react'
import { type ReactElement, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useInstanceKinds } from '../instances/instance-kinds'
import type { InstanceRow } from '../instances/instances-model'
import { CalendarImportDialog, IMPORTED_CALENDAR_INSTANCE_KIND } from './CalendarImportDialog'

function ImportFileButton(): ReactElement | null {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const kinds = useInstanceKinds({
    functionCap: 'calendar-source',
    kind: IMPORTED_CALENDAR_INSTANCE_KIND,
  })
  const option = kinds.options[0]
  if (option === undefined) return null
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <FileUp className="h-3.5 w-3.5" aria-hidden />
        {t('calendarImport.importFile', 'Import file')}
      </Button>
      {open && (
        <CalendarImportDialog
          target={{ mode: 'create', addonId: option.addonId, kind: option.kind }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

function ReimportButton({ row }: { readonly row: InstanceRow }): ReactElement {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton
        icon={Upload}
        variant="ghost"
        size="sm"
        aria-label={t('calendarImport.reimportLabel', 'Re-import {{name}} from a file', {
          name: row.name,
        })}
        onClick={() => setOpen(true)}
      />
      {open && (
        <CalendarImportDialog
          target={{ mode: 'reimport', instanceId: row.id, name: row.name }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

/** Row action: Re-import on an imported calendar, nothing on another provider's row. */
export function reimportCalendarAction(row: InstanceRow): ReactElement | null {
  return row.kindId === IMPORTED_CALENDAR_INSTANCE_KIND ? <ReimportButton row={row} /> : null
}

/** Page action beside Add. */
export function importCalendarFileAction(): ReactElement {
  return <ImportFileButton />
}
