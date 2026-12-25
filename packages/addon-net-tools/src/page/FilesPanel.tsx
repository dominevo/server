import type { NetFileEntry, NetFilesListResult, NetHost } from '@dominevo/types'
import {
  type AddonPageProps,
  Breadcrumb,
  Button,
  type DataColumn,
  DataTable,
  EmptyState,
  ErrorBox,
  FileInput,
  IconButton,
  KebabMenu,
  Select,
  Skeleton,
  useNetFilesRemove,
  useNetFilesRename,
  usePrompt,
} from '@dominevo/ui-library'
import {
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  Download,
  File as FileIcon,
  Folder,
  FolderInput,
  FolderOpen,
  Info,
  Pencil,
  RefreshCw,
  ShieldAlert,
  ShieldQuestion,
  Trash2,
  Upload,
} from 'lucide-react'
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n/index.js'
import {
  DEFAULT_FILE_SORT,
  FILE_SORT_KEYS,
  nextFileSort,
  rowAction,
  sortFiles,
  type FileSort,
  type FileSortKey,
} from '../shared/file-view'
import { FileInfoDialog } from './FileInfoDialog'
import { downloadShareFile, NetBytesError, uploadShareFile } from './lib/bytes'
import { formatSize, formatWhen, isEntryName, joinPath, parentOf, pathSegments } from './lib/format'
import { messageOf, RefusedError, refusalText } from './lib/refusals'

export interface FilesPanelProps {
  readonly trpc: AddonPageProps['trpc']
  readonly host: NetHost
  readonly shareId: string | null
  readonly path: string
  readonly onNavigate: (shareId: string, path: string) => void
  /** Ask for the key of this port (absent = the host's SSH port) to be confirmed. */
  readonly onConfirmKey: (port: number | undefined) => void
  readonly onOpenVault: () => void
  readonly onAddShare: () => void
  /** Bumped by the page after a key was confirmed or forgotten: list again. */
  readonly reloadKey: number
}

type Listing =
  | { readonly state: 'loading' }
  | { readonly state: 'answered'; readonly result: NetFilesListResult }
  | { readonly state: 'failed'; readonly message: string }

const LOADING: Listing = { state: 'loading' }

const SORT_LABEL_KEYS = {
  name: 'files.sortName',
  size: 'files.sortSize',
  modified: 'files.sortModified',
} as const satisfies Readonly<Record<FileSortKey, string>>

function sortKeyOf(value: string): FileSortKey {
  return FILE_SORT_KEYS.find((key) => key === value) ?? DEFAULT_FILE_SORT.key
}

/**
 * The files of one share (D1156). Listing, rename, move and delete are cap
 * methods; download and upload go through the hub's data plane. An unconfirmed
 * key is asked for here; a changed one stops everything.
 */
export function FilesPanel({
  trpc,
  host,
  shareId,
  path,
  onNavigate,
  onConfirmKey,
  onOpenVault,
  onAddShare,
  reloadKey,
}: FilesPanelProps): JSX.Element {
  const { t, lang } = useT()
  const prompt = usePrompt()
  const rename = useNetFilesRename()
  const remove = useNetFilesRemove()
  const [listing, setListing] = useState<Listing>(LOADING)
  const [reload, setReload] = useState(0)
  const [actionProblem, setActionProblem] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [sort, setSort] = useState<FileSort>(DEFAULT_FILE_SORT)
  const [infoOf, setInfoOf] = useState<NetFileEntry | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const share = host.shares.find((candidate) => candidate.id === shareId) ?? host.shares[0]
  const activeShareId = share?.id ?? null

  useEffect(() => {
    if (activeShareId === null) return
    let live = true
    setListing(LOADING)
    trpc.netFiles.list
      .mutate({ hostId: host.id, shareId: activeShareId, path })
      .then((result) => {
        if (live) setListing({ state: 'answered', result })
      })
      .catch((error: unknown) => {
        if (live) setListing({ state: 'failed', message: messageOf(error) })
      })
    return () => {
      live = false
    }
  }, [trpc, host.id, activeShareId, path, reload, reloadKey])

  const refresh = useCallback((): void => setReload((n) => n + 1), [])

  const renameTo = useCallback(
    async (from: string, to: string): Promise<void> => {
      if (activeShareId === null) return
      setActionProblem(null)
      try {
        const result = await rename.mutateAsync({
          hostId: host.id,
          shareId: activeShareId,
          path: from,
          toPath: to,
        })
        if (result.kind === 'refused') setActionProblem(refusalText(t, result.reason))
        else refresh()
      } catch (error) {
        setActionProblem(messageOf(error))
      }
    },
    [activeShareId, host.id, rename, refresh, t],
  )

  const downloadEntry = useCallback(
    (name: string): void => {
      if (activeShareId === null) return
      setActionProblem(null)
      downloadShareFile(
        { hostId: host.id, shareId: activeShareId, path: joinPath(path, name) },
        name,
      ).catch((error: unknown) =>
        setActionProblem(
          error instanceof NetBytesError ? refusalText(t, error.reason) : messageOf(error),
        ),
      )
    },
    [activeShareId, host.id, path, t],
  )

  // The one meaning of a row, shared by its name, the rest of the row and the menu: see `rowAction`.
  const activate = useCallback(
    (row: NetFileEntry): void => {
      if (activeShareId === null) return
      const action = rowAction(row, true)
      if (action === 'open-folder') onNavigate(activeShareId, joinPath(path, row.name))
      else if (action === 'download') downloadEntry(row.name)
      else setInfoOf(row)
    },
    [activeShareId, path, onNavigate, downloadEntry],
  )

  const columns = useMemo<readonly DataColumn<NetFileEntry>[]>(() => {
    if (share === undefined) return []
    const address = (name: string) => ({
      hostId: host.id,
      shareId: share.id,
      path: joinPath(path, name),
    })
    return [
      {
        key: 'name',
        mobile: 'primary',
        header: t('files.name'),
        notSortableReason: t('files.sortNotInHeader'),
        render: (row) =>
          row.kind === 'folder' ? (
            <Button
              variant="unstyled"
              className="flex min-w-0 items-center gap-2 text-left text-foreground hover:underline"
              onClick={() => onNavigate(share.id, joinPath(path, row.name))}
            >
              <Folder className="h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" />
              <span className="truncate">{row.name}</span>
            </Button>
          ) : (
            <span className="flex min-w-0 items-center gap-2 text-foreground">
              <FileIcon className="h-4 w-4 shrink-0 text-foreground-subtle" aria-hidden="true" />
              <span className="truncate">{row.name}</span>
            </span>
          ),
      },
      {
        key: 'size',
        mobile: 'detail',
        header: t('files.size'),
        align: 'right',
        nowrap: true,
        notSortableReason: t('files.sortNotInHeader'),
        render: (row) => formatSize(row.size),
      },
      {
        key: 'modified',
        mobile: 'hidden',
        header: t('files.modified'),
        align: 'right',
        nowrap: true,
        notSortableReason: t('files.sortNotInHeader'),
        render: (row) => formatWhen(row.modifiedAt, lang),
      },
      {
        key: 'actions',
        mobile: 'keep',
        align: 'right',
        width: '3rem',
        notSortableReason: t('common.actions'),
        render: (row, _index, table) => (
          <KebabMenu
            title={t('files.actionsFor', { name: row.name })}
            items={[
              {
                id: 'download',
                label: t('files.download'),
                icon: Download,
                hidden: row.kind !== 'file',
                onClick: () => downloadEntry(row.name),
              },
              {
                id: 'info',
                label: t('files.info'),
                icon: Info,
                onClick: () => setInfoOf(row),
              },
              {
                id: 'rename',
                label: t('files.rename'),
                icon: Pencil,
                hidden: share.readOnly,
                onClick: () => {
                  void prompt({
                    title: t('files.renameTitle', { name: row.name }),
                    label: t('files.newName'),
                    defaultValue: row.name,
                    confirmLabel: t('files.rename'),
                    validate: (value) => (isEntryName(value) ? null : t('files.badName')),
                  }).then((next) => {
                    if (next === null || next.trim() === row.name) return
                    void renameTo(joinPath(path, row.name), joinPath(path, next.trim()))
                  })
                },
              },
              {
                id: 'move',
                label: t('files.move'),
                icon: FolderInput,
                hidden: share.readOnly,
                onClick: () => {
                  void prompt({
                    title: t('files.moveTitle', { name: row.name }),
                    message: t('files.moveMessage', { share: share.label ?? share.name }),
                    label: t('files.destination'),
                    defaultValue: path,
                    placeholder: t('files.destinationPlaceholder'),
                    confirmLabel: t('files.move'),
                    validate: (value) =>
                      pathSegments(value).some((part) => part === '..' || part === '.')
                        ? t('files.badDestination')
                        : null,
                  }).then((next) => {
                    if (next === null) return
                    const destination = pathSegments(next).join('/')
                    if (destination === pathSegments(path).join('/')) return
                    void renameTo(joinPath(path, row.name), joinPath(destination, row.name))
                  })
                },
              },
              {
                id: 'delete',
                label: t('files.delete'),
                icon: Trash2,
                danger: true,
                hidden: share.readOnly,
                onClick: () => {
                  void table.destructive(row, {
                    title: t('files.deleteTitle', { name: row.name }),
                    message:
                      row.kind === 'folder'
                        ? t('files.deleteFolderMessage', { host: host.label })
                        : t('files.deleteFileMessage', { host: host.label }),
                    confirmLabel: t('files.delete'),
                    run: async () => {
                      const result = await remove.mutateAsync(address(row.name))
                      if (result.kind === 'refused') {
                        throw new RefusedError(refusalText(t, result.reason))
                      }
                      refresh()
                    },
                  })
                },
              },
            ]}
          />
        ),
      },
    ]
  }, [
    share,
    host.id,
    host.label,
    path,
    t,
    lang,
    onNavigate,
    prompt,
    renameTo,
    remove,
    refresh,
    downloadEntry,
  ])

  if (share === undefined) {
    return (
      <EmptyState
        icon={FolderOpen}
        title={t('files.noSharesTitle')}
        description={t('files.noSharesBody')}
        action={
          <Button variant="primary" onClick={onAddShare}>
            {t('share.add')}
          </Button>
        }
      />
    )
  }

  const upload = async (files: FileList): Promise<void> => {
    setActionProblem(null)
    setUploading(true)
    try {
      for (const file of Array.from(files)) {
        await uploadShareFile(
          { hostId: host.id, shareId: share.id, path: joinPath(path, file.name) },
          file,
        )
      }
    } catch (error) {
      setActionProblem(
        error instanceof NetBytesError ? refusalText(t, error.reason) : messageOf(error),
      )
    } finally {
      setUploading(false)
      refresh()
    }
  }

  const segments = pathSegments(path)
  const crumbs = [
    { label: share.label ?? share.name, onClick: () => onNavigate(share.id, '') },
    ...segments.map((segment, index) => ({
      label: segment,
      onClick: () => onNavigate(share.id, segments.slice(0, index + 1).join('/')),
    })),
  ]
  const result = listing.state === 'answered' ? listing.result : null
  const keyPort = share.port ?? undefined

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {host.shares.length > 1 ? (
          <Select
            wrapperClassName="relative w-full sm:w-56"
            aria-label={t('files.share')}
            value={share.id}
            options={host.shares.map((candidate) => ({
              value: candidate.id,
              label: `${candidate.label ?? candidate.name} · ${candidate.protocol.toUpperCase()}`,
            }))}
            onChange={(e) => onNavigate(e.target.value, '')}
          />
        ) : null}
        <Breadcrumb items={crumbs} className="min-w-0 flex-1" />
        {segments.length > 0 ? (
          <p className="w-full truncate text-xs text-foreground-muted md:hidden">
            {`/${segments.join('/')}`}
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          {segments.length > 0 ? (
            <Button variant="ghost" size="sm" onClick={() => onNavigate(share.id, parentOf(path))}>
              {t('files.up')}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={refresh}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {t('files.refresh')}
          </Button>
          {share.readOnly ? null : (
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={uploading || result?.kind !== 'listed'}
                onClick={() => fileInput.current?.click()}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                {uploading ? t('files.uploading') : t('files.upload')}
              </Button>
              <FileInput
                ref={fileInput}
                multiple
                onChange={(e) => {
                  const picked = e.target.files
                  if (picked !== null && picked.length > 0) void upload(picked)
                  e.target.value = ''
                }}
              />
            </>
          )}
        </div>
      </div>

      {actionProblem !== null ? <ErrorBox message={actionProblem} /> : null}

      {result?.kind === 'listed' ? (
        <div className="flex items-center gap-2">
          <span className="text-xs text-foreground-muted">{t('files.sortBy')}</span>
          <Select
            wrapperClassName="relative w-40"
            aria-label={t('files.sortBy')}
            value={sort.key}
            options={FILE_SORT_KEYS.map((key) => ({ value: key, label: t(SORT_LABEL_KEYS[key]) }))}
            onChange={(e) =>
              setSort((current) => ({ key: sortKeyOf(e.target.value), dir: current.dir }))
            }
          />
          <IconButton
            icon={sort.dir === 'asc' ? ArrowUpNarrowWide : ArrowDownNarrowWide}
            variant="secondary"
            aria-label={sort.dir === 'asc' ? t('files.sortAscending') : t('files.sortDescending')}
            onClick={() => setSort((current) => nextFileSort(current, current.key))}
          />
        </div>
      ) : null}

      {listing.state === 'loading' ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : null}
      {listing.state === 'failed' ? <ErrorBox message={listing.message} onRetry={refresh} /> : null}
      {result?.kind === 'listed' ? (
        <DataTable
          columns={columns}
          rows={sortFiles(result.entries, sort)}
          rowKey={(row) => row.name}
          onRowClick={activate}
          emptyMessage={t('files.emptyFolder')}
        />
      ) : null}
      {infoOf === null ? null : (
        <FileInfoDialog
          entry={infoOf}
          dir={path}
          trpc={trpc}
          hostId={host.id}
          shareId={share.id}
          onClose={() => setInfoOf(null)}
        />
      )}
      {result?.kind === 'refused' && result.reason === 'host-key-unknown' ? (
        <EmptyState
          icon={ShieldQuestion}
          title={t('files.keyUnknownTitle')}
          description={t('files.keyUnknownBody', { host: host.label })}
          action={
            <Button variant="primary" onClick={() => onConfirmKey(keyPort)}>
              {t('files.checkKey')}
            </Button>
          }
        />
      ) : null}
      {result?.kind === 'refused' && result.reason === 'host-key-changed' ? (
        <EmptyState
          icon={ShieldAlert}
          title={t('hostKey.changedTitle')}
          description={t('hostKey.changedBody', { address: host.address })}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="secondary" onClick={() => onConfirmKey(keyPort)}>
                {t('files.compareKeys')}
              </Button>
              <Button variant="secondary" onClick={onOpenVault}>
                {t('hostKey.openKnownHosts')}
              </Button>
            </div>
          }
        />
      ) : null}
      {result?.kind === 'refused' &&
      result.reason !== 'host-key-unknown' &&
      result.reason !== 'host-key-changed' ? (
        <ErrorBox title={refusalText(t, result.reason)} message={result.detail} onRetry={refresh} />
      ) : null}
    </div>
  )
}
