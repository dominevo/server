/**
 * Step one of "search the IR library": one tab per library source (the server
 * cap says which exist), a search with a category, and the files that match,
 * each with how many keys of THIS remote the file already serves. A source that
 * could not be reached is listed as unknown, never as empty.
 */
import type { IrLibraryFileRef, IrLibraryFileSummary, IrLibrarySource } from '@dominevo/types'
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorBox,
  FormField,
  Input,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TABLE_SCROLL_MAX_H,
  useDebouncedString,
  useIrLibraryCoverage,
  useIrLibraryDescribe,
  useIrLibrarySearch,
} from '@dominevo/ui-library'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { libraryErrorText } from './ir-library-text'

export interface LibraryFile {
  readonly source: IrLibrarySource
  readonly file: IrLibraryFileSummary
}

export interface IrLibraryFilesProps {
  /** The standard roles of this remote the coverage is asked about. */
  readonly roleNames: readonly string[]
  /** The file the remote remembers, marked "in use". */
  readonly remembered: IrLibraryFileRef | null
  readonly onOpen: (file: LibraryFile) => void
}

const COVERAGE_BATCH = 50
const SEARCH_DEBOUNCE_MS = 300

interface SourcePaneProps extends IrLibraryFilesProps {
  readonly source: IrLibrarySource
}

function SourcePane({ source, roleNames, remembered, onOpen }: SourcePaneProps): ReactNode {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const debounced = useDebouncedString(query, SEARCH_DEBOUNCE_MS)
  const base = { sourceId: source.id, addonId: source.addonId }
  const search = useIrLibrarySearch({
    ...base,
    query: debounced,
    ...(category === '' ? {} : { category }),
  })
  const files = search.data?.status === 'ok' ? search.data.files : []
  const fileIds = files.slice(0, COVERAGE_BATCH).map((f) => f.fileId)
  const coverage = useIrLibraryCoverage(
    { ...base, fileIds, roleNames: [...roleNames] },
    { enabled: fileIds.length > 0 && roleNames.length > 0 },
  )
  const served = useMemo(() => {
    const map = new Map<string, number>()
    if (coverage.data?.status === 'ok') {
      for (const c of coverage.data.files) map.set(c.fileId, c.served.length)
    }
    return map
  }, [coverage.data])
  const rows = useMemo(() => {
    const isUse = (f: IrLibraryFileSummary): boolean =>
      remembered !== null && remembered.sourceId === source.id && remembered.fileId === f.fileId
    return [...files].sort(
      (a, b) =>
        Number(isUse(b)) - Number(isUse(a)) ||
        (served.get(b.fileId) ?? -1) - (served.get(a.fileId) ?? -1),
    )
  }, [files, remembered, served, source.id])

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <FormField label={t('remote.library.search')}>
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="library-search"
          />
        </FormField>
        {source.categories.length > 1 && (
          <FormField label={t('remote.library.category')}>
            <Select
              value={category}
              options={[
                { value: '', label: t('remote.library.allCategories') },
                ...source.categories.map((c) => ({ value: c, label: c })),
              ]}
              onChange={(e) => setCategory(e.target.value)}
              data-testid="library-category"
            />
          </FormField>
        )}
      </div>
      {search.data?.status === 'failed' && (
        <ErrorBox
          title={t('remote.library.unreadable')}
          message={libraryErrorText(t, search.data.error)}
          onRetry={() => void search.refetch()}
        />
      )}
      {search.status === 'error' && (
        <ErrorBox
          title={t('remote.library.unreadable')}
          message={search.error?.message ?? ''}
          onRetry={() => void search.refetch()}
        />
      )}
      {search.data === undefined && search.status === 'pending' && (
        <p role="status" className="text-xs text-foreground-subtle">
          {t('remote.library.loading')}
        </p>
      )}
      {search.data?.status === 'ok' && (
        <>
          <p className="text-xs text-foreground-muted">
            {t('remote.library.filesCount', { count: files.length })}
            {search.data.truncated ? ` · ${t('remote.library.moreFiles')}` : ''}
            {' · '}
            {t('remote.library.coverageHelp')}
          </p>
          <DataTable
            rows={rows}
            rowKey={(f) => f.fileId}
            maxBodyHeight={TABLE_SCROLL_MAX_H}
            emptyMessage={t('remote.library.noFiles')}
            onRowClick={(file) => onOpen({ source, file })}
            columns={[
              {
                key: 'file',
                header: t('remote.library.colFile'),
                mobile: 'primary',
                nowrap: false,
                render: (f) => (
                  <span className="block min-w-0">
                    <span className="block truncate text-sm text-foreground">{f.name}</span>
                    <span className="block truncate text-caption text-foreground-muted">
                      {[
                        f.protocol,
                        f.commandCount === undefined
                          ? undefined
                          : t('remote.library.commandsCount', { count: f.commandCount }),
                      ]
                        .filter((p): p is string => p !== undefined)
                        .join(' · ')}
                    </span>
                  </span>
                ),
              },
              {
                key: 'coverage',
                header: t('remote.library.colCoverage'),
                mobile: 'keep',
                align: 'right',
                render: (f) => {
                  const count = served.get(f.fileId)
                  return (
                    <span className="flex flex-wrap items-center justify-end gap-1">
                      {count === undefined ? (
                        <Badge variant="neutral">{t('remote.library.coverageUnknown')}</Badge>
                      ) : (
                        <Badge variant={count > 0 ? 'success' : 'neutral'}>
                          {t('remote.library.covers', { count, total: roleNames.length })}
                        </Badge>
                      )}
                      {remembered?.sourceId === source.id && remembered.fileId === f.fileId && (
                        <Badge variant="warning">{t('remote.library.inUse')}</Badge>
                      )}
                    </span>
                  )
                },
              },
            ]}
          />
        </>
      )}
    </div>
  )
}

export function IrLibraryFiles(props: IrLibraryFilesProps): ReactNode {
  const { t } = useTranslation()
  const sources = useIrLibraryDescribe({})
  const [picked, setPicked] = useState<string | null>(null)
  if (sources.status === 'error') {
    return (
      <ErrorBox
        title={t('remote.library.unreadable')}
        message={sources.error?.message ?? ''}
        onRetry={() => void sources.refetch()}
      />
    )
  }
  if (sources.data === undefined) {
    return (
      <p role="status" className="text-xs text-foreground-subtle">
        {t('remote.library.loading')}
      </p>
    )
  }
  if (sources.data.length === 0) return <EmptyState title={t('remote.library.noSources')} />
  const list = sources.data
  const open =
    list.find((s) => s.id === picked)?.id ??
    list.find((s) => s.id === props.remembered?.sourceId)?.id ??
    list[0]?.id ??
    ''
  return (
    <Tabs value={open} onValueChange={setPicked}>
      <TabsList aria-label={t('remote.library.sources')}>
        {list.map((s) => (
          <TabsTrigger key={s.id} value={s.id} data-testid={`library-source-${s.id}`}>
            {s.label}
            {s.status === 'failed' && (
              <Badge variant="warning">{t('remote.library.coverageUnknown')}</Badge>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
      {list.map((s) => (
        <TabsContent key={s.id} value={s.id} className="pt-3">
          {s.status === 'failed' ? (
            <p role="alert" className="text-xs text-warning" data-testid="library-source-unknown">
              {t('remote.library.sourceUnknown', { reason: libraryErrorText(t, s.error) })}
            </p>
          ) : (
            <SourcePane {...props} source={s} />
          )}
        </TabsContent>
      ))}
    </Tabs>
  )
}
