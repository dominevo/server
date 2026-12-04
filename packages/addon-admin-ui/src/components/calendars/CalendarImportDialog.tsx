/**
 * `CalendarImportDialog` — import a CSV or Excel file as a calendar. The file is read and parsed in
 * the browser (`calendar-import-file.ts`), shown as a preview (row count, the first rows, the
 * lines that could not be read), and only then sent: a NEW calendar is created and filled, an
 * EXISTING imported calendar has all its events replaced.
 */
import {
  Button,
  DataTable,
  type DataColumn,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  FileInput,
  FormField,
  Input,
  TABLE_SCROLL_MAX_H,
  useAlert,
  useCalendarsImportCalendarEvents,
  useIntegrationInstancesCreateInstance,
  useSystem,
} from '@dominevo/ui-library'
import type {
  CalendarImportEventsResult,
  CalendarTableError,
  ImportedCalendarRow,
} from '@dominevo/types'
import { useQueryClient } from '@tanstack/react-query'
import { FileUp, Loader2 } from 'lucide-react'
import { type ChangeEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readCalendarFile } from './calendar-import-file'
import { HOLDER_QUERY_KEY } from '../instances/use-instances-data'
import {
  type CalendarImportPreview,
  discardCreatedCalendar,
  previewCalendarTable,
} from './calendar-import-model'

/**
 * The kind a Re-import row is matched on. The row only carries its `kindId`, and the served-kind
 * lookup (`useInstanceKinds`) answers per provider, not per row, so the match keeps the constant;
 * the CREATE path sends the kind the lookup returns.
 */
export const IMPORTED_CALENDAR_INSTANCE_KIND = 'imported-calendar'

export type CalendarImportTarget =
  | { readonly mode: 'create'; readonly addonId: string; readonly kind: string }
  | { readonly mode: 'reimport'; readonly instanceId: string; readonly name: string }

export interface CalendarImportDialogProps {
  readonly target: CalendarImportTarget
  readonly onClose: () => void
}

export function CalendarImportDialog({ target, onClose }: CalendarImportDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const system = useSystem()
  const alert = useAlert()
  const fileInput = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  const [preview, setPreview] = useState<CalendarImportPreview | null>(null)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const [result, setResult] = useState<CalendarImportEventsResult | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const create = useIntegrationInstancesCreateInstance()
  const importEvents = useCalendarsImportCalendarEvents()
  const busy = create.isPending || importEvents.isPending
  const creating = target.mode === 'create'

  const onFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file === undefined) return
    setFileName(file.name)
    setFailure(null)
    const read = await readCalendarFile(file)
    if (!read.ok) {
      setPreview(null)
      setFileProblem(
        read.reason === 'xls'
          ? t(
              'calendarImport.xls',
              'Old .xls files are not supported. Save the sheet as .xlsx or .csv and pick it again.',
            )
          : read.reason === 'unsupported'
            ? t('calendarImport.unsupported', 'Pick a .csv or .xlsx file.')
            : t('calendarImport.unreadable', 'The file could not be read.'),
      )
      return
    }
    setFileProblem(null)
    setPreview(previewCalendarTable(read.table))
  }

  const canImport =
    preview?.importable === true && (!creating || name.trim() !== '') && !busy && result === null

  const runImport = async (): Promise<void> => {
    if (preview === null) return
    setFailure(null)
    try {
      let instanceId = createdId
      if (target.mode === 'create' && instanceId === null) {
        const created = await create.mutateAsync({
          addonId: target.addonId,
          name: name.trim(),
          values: {},
          kind: target.kind,
        })
        instanceId = created.id
        setCreatedId(created.id)
      }
      if (instanceId === null) instanceId = target.mode === 'reimport' ? target.instanceId : null
      if (instanceId === null) return
      setResult(await importEvents.mutateAsync({ instanceId, rows: [...preview.rows] }))
      refreshCalendars()
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err))
    }
  }

  const refreshCalendars = (): void => {
    void queryClient.invalidateQueries({ queryKey: [['calendars']] })
    void queryClient.invalidateQueries({ queryKey: [['integrationInstances']] })
    void queryClient.invalidateQueries({ queryKey: [HOLDER_QUERY_KEY] })
  }

  // Closing after a create whose import failed would leave an empty calendar behind: remove it.
  const close = async (): Promise<void> => {
    if (target.mode === 'create' && result === null) {
      const outcome = await discardCreatedCalendar(createdId, async (id) => {
        await system.trpcClient.integrationInstances.deleteInstance.mutate({
          addonId: target.addonId,
          id,
        })
      })
      if (outcome !== 'none') refreshCalendars()
      if (outcome === 'kept') {
        await alert({
          title: t('calendarImport.keptTitle', 'An empty calendar was created'),
          message: t(
            'calendarImport.keptMessage',
            '{{name}} exists without events because the import failed. Re-import it from the calendars list or delete it.',
            { name: name.trim() },
          ),
          variant: 'danger',
        })
      }
    }
    onClose()
  }

  const rowColumns: readonly DataColumn<ImportedCalendarRow>[] = [
    {
      key: 'date',
      mobile: 'keep',
      header: t('calendarImport.colDate', 'Date'),
      render: (row) => row.date,
      notSortableReason: t('calendarImport.previewOrder', 'Shown in file order'),
    },
    {
      key: 'time',
      mobile: 'keep',
      header: t('calendarImport.colTime', 'Time'),
      render: (row) =>
        row.time === undefined
          ? t('calendarImport.allDay', 'All day')
          : `${row.time}${row.endTime === undefined ? '' : ` – ${row.endTime}`}`,
      notSortableReason: t('calendarImport.previewOrder', 'Shown in file order'),
    },
    {
      key: 'title',
      mobile: 'primary',
      header: t('calendarImport.colTitle', 'Title'),
      nowrap: false,
      render: (row) => row.title,
      notSortableReason: t('calendarImport.previewOrder', 'Shown in file order'),
    },
  ]
  const errorColumns: readonly DataColumn<CalendarTableError>[] = [
    {
      key: 'line',
      mobile: 'keep',
      header: t('calendarImport.colLine', 'Line'),
      render: (row) => row.line,
      notSortableReason: t('calendarImport.previewOrder', 'Shown in file order'),
    },
    {
      key: 'reason',
      mobile: 'primary',
      header: t('calendarImport.colReason', 'Problem'),
      nowrap: false,
      render: (row) => row.reason,
      notSortableReason: t('calendarImport.previewOrder', 'Shown in file order'),
    },
  ]

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && void close()}>
      <DialogContent width="lg" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>
            {creating
              ? t('calendarImport.titleCreate', 'Import a calendar from a file')
              : t('calendarImport.titleReimport', 'Re-import {{name}}', {
                  name: target.mode === 'reimport' ? target.name : '',
                })}
          </DialogTitle>
          <DialogDescription>
            {creating
              ? t(
                  'calendarImport.descCreate',
                  'Pick a .csv or .xlsx file with a date column and a title column. It is read in your browser; nothing is sent until you import.',
                )
              : t(
                  'calendarImport.descReimport',
                  'The events in the file replace every event this calendar has now.',
                )}
          </DialogDescription>
          <DialogDescription>
            {t(
              'calendarImport.descDatetime',
              'A cell holding both a date and a time imports as an all-day date: put the time in its own column.',
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {creating && (
            <FormField label={t('calendarImport.name', 'Calendar name')} required>
              <Input
                value={name}
                disabled={createdId !== null}
                onChange={(e) => setName(e.target.value)}
                data-testid="calendar-import-name"
              />
            </FormField>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <FileInput
              ref={fileInput}
              accept=".csv,.xlsx"
              className="hidden"
              onChange={(e) => void onFile(e)}
              data-testid="calendar-import-file"
            />
            <Button
              size="sm"
              variant="outline"
              disabled={busy || result !== null}
              onClick={() => fileInput.current?.click()}
            >
              <FileUp className="mr-1 h-3 w-3" aria-hidden />
              {t('calendarImport.chooseFile', 'Choose file')}
            </Button>
            {fileName !== null && (
              <span className="truncate font-mono text-xs text-foreground-subtle">{fileName}</span>
            )}
          </div>
          {fileProblem !== null && <ErrorBox message={fileProblem} />}
          {preview !== null && result === null && (
            <div className="space-y-3" data-testid="calendar-import-preview">
              <p className="text-sm text-foreground">
                {t('calendarImport.rowCount', '{{count}} events ready to import', {
                  count: preview.rows.length,
                })}
              </p>
              {preview.overLimit && (
                <ErrorBox
                  message={t(
                    'calendarImport.overLimit',
                    'The file has too many events for one calendar. Split it and import the parts as separate calendars.',
                  )}
                />
              )}
              {preview.sample.length > 0 && (
                <DataTable
                  columns={rowColumns}
                  rows={preview.sample}
                  rowKey={(_row, index) => index}
                />
              )}
              {preview.errors.length > 0 && (
                <div className="space-y-1">
                  <p className="text-sm text-warning">
                    {t('calendarImport.errorCount', '{{count}} lines cannot be imported', {
                      count: preview.errors.length,
                    })}
                  </p>
                  <DataTable
                    columns={errorColumns}
                    rows={preview.errors}
                    rowKey={(_row, index) => index}
                    maxBodyHeight={TABLE_SCROLL_MAX_H}
                  />
                </div>
              )}
            </div>
          )}
          {result !== null && (
            <p className="text-sm text-foreground" data-testid="calendar-import-result">
              {t('calendarImport.result', '{{imported}} events imported, {{rejected}} rejected.', {
                imported: result.imported,
                rejected: result.rejected,
              })}
            </p>
          )}
          {failure !== null && <ErrorBox message={failure} />}
        </DialogBody>
        <DialogFooter>
          {result === null ? (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => void close()}>
                {t('common.cancel', 'Cancel')}
              </Button>
              <Button disabled={!canImport} onClick={() => void runImport()}>
                {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
                {creating
                  ? t('calendarImport.import', 'Import')
                  : t('calendarImport.replace', 'Replace events')}
              </Button>
            </>
          ) : (
            <Button onClick={() => void close()}>{t('common.close', 'Close')}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
