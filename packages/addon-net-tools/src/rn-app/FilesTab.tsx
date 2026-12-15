/**
 * FilesTab — the file browser of ONE share, opened from the host page: walk its folders and (on the web build)
 * download and upload. Rename / move and delete work on a share that is not read-only (the host is the
 * caller's own, D1170); every delete asks first. A refusal names its cause; an unconfirmed or changed host
 * key leads to the trust screen.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, StyleSheet, View } from 'react-native'
import {
  DataList,
  DataListRow,
  Section,
  useAuthHeaders,
  useConfirm,
  useHostBack,
  useHubUrl,
  useNotice,
  Icon,
  type KitColumn,
  type KitGroupBy,
} from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { rowAction } from '../shared/file-view.js'
import { FileInfoScreen } from './FileInfoScreen.js'
import { HostKeyScreen } from './HostKeyScreen.js'
import { ActionButton, ReadWarning } from './NetUi.js'
import { PasteBar } from './PasteBar.js'
import { PromptScreen } from './PromptScreen.js'
import { useNetClipboard } from './NetClipboard.js'
import { addToClip, pasteBar, pasteRequest, type ClipOperation } from './net-clipboard.js'
import { useNetActions, type NetData } from './net-api.js'
import {
  errorText,
  fileCapabilities,
  formatSize,
  formatWhen,
  isEntryName,
  joinPath,
  listingState,
  parentOf,
  pathSegments,
  refusalKey,
  renameTarget,
  shareChoices,
  type FileRow,
  type ListingState,
  type ShareChoice,
} from './net-model.js'
import { refusalAction } from './net-setup.js'
import type { NetBrowsableHostRow, NetHostRow } from './net-schemas.js'
import { buildFileTable, orderedFileRows, plainColumn, type FileTableLabels } from './net-tables.js'
import { SPACING } from './net-tokens.js'
import { downloadShareFile, pickFile, uploadShareFile } from './net-transfer.js'
import { useNetLanguage, useNetT } from './use-net-t.js'

type Pushed =
  | { readonly kind: 'rename'; readonly row: FileRow }
  | { readonly kind: 'key'; readonly host: NetHostRow }
  | { readonly kind: 'info'; readonly row: FileRow }

type Listing =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | ListingState

const IS_WEB = Platform.OS === 'web'

export function FilesTab({
  hostId,
  shareId,
  browsable,
  onScreen,
  hosts,
  onHostKeyChanged,
  onFixSignIn,
  onAddShare,
  retryToken,
}: {
  readonly browsable: NetData<readonly NetBrowsableHostRow[]>
  /**
   * The connection this view is: one share of one host. The view keeps its own folder, listing and screens, so a
   * tab strip can keep several of them (keyed by host and share) without sharing state through the host page.
   */
  readonly hostId: string
  readonly shareId: string
  /** A refusal about the sign-in leads to it; a missing share leads to adding one. */
  readonly onFixSignIn: () => void
  readonly onAddShare: () => void
  /** Changes when the fingerprint was confirmed or the sign-in saved: a refused listing then loads again. */
  readonly retryToken: string
  /** The caller's hosts, to open the trust screen from a host-key refusal. */
  readonly hosts: readonly NetHostRow[]
  readonly onHostKeyChanged: () => void
  /** A screen of its own (info, rename, trust) is open over the list: the host chrome steps aside. */
  readonly onScreen: (open: boolean) => void
}): React.JSX.Element {
  const t = useNetT()
  const language = useNetLanguage()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()
  const hubUrl = useHubUrl()
  const headers = useAuthHeaders()
  const choices = useMemo(
    () => shareChoices(browsable.data ?? []).filter((c) => c.hostId === hostId),
    [browsable.data, hostId],
  )
  const [dir, setDir] = useState('')
  const [listing, setListing] = useState<Listing>({ kind: 'loading' })
  const [pushed, setPushed] = useState<Pushed | null>(null)
  const [nonce, setNonce] = useState(0)
  const clipboard = useNetClipboard()
  const [pasting, setPasting] = useState(false)

  const share: ShareChoice | undefined = choices.find((c) => c.shareId === shareId)
  const caps = fileCapabilities({
    owner: true,
    readOnly: share?.readOnly ?? true,
    web: IS_WEB,
  })
  const reload = useCallback((): void => setNonce((n) => n + 1), [])

  const screenOpen = pushed !== null
  useEffect(() => {
    onScreen(screenOpen)
    return () => onScreen(false)
  }, [screenOpen, onScreen])

  // What the refusal was about changed (fingerprint confirmed, sign-in saved): list again.
  const lastToken = useRef(retryToken)
  useEffect(() => {
    if (lastToken.current === retryToken) return
    lastToken.current = retryToken
    reload()
  }, [retryToken, reload])

  useEffect(() => {
    if (share === undefined) return
    let live = true
    setListing({ kind: 'loading' })
    actions.listFolder(share.hostId, share.shareId, dir).then(
      (result) => {
        if (live) setListing(listingState(result))
      },
      (err: unknown) => {
        if (live) setListing({ kind: 'failed', message: errorText(err) })
      },
    )
    return () => {
      live = false
    }
  }, [actions, share?.hostId, share?.shareId, dir, nonce, browsable.data])

  // Back goes up a folder before it leaves the app; a pushed screen answers Back itself.
  useHostBack(() => {
    if (pushed !== null || dir === '') return false
    setDir(parentOf(dir))
    return true
  })

  const rows = listing.kind === 'listed' ? listing.rows : []
  const labels = useMemo(
    (): FileTableLabels => ({
      name: t('net.file.name'),
      size: t('net.file.size'),
      modified: t('net.file.modified'),
      sizeText: (row) => (row.isFolder ? null : formatSize(row.size)),
      whenText: (row) => formatWhen(row.modifiedAt, language),
    }),
    [t, language],
  )
  const definition = useMemo(() => buildFileTable(labels), [labels])
  const table = useDataTable(definition, rows)
  const sortColumns = useMemo(
    () =>
      definition.columns
        .filter((c) => c.sortable === true)
        .map((c) => ({ id: c.id, label: c.label })),
    [definition],
  )
  const columns: readonly KitColumn<FileRow>[] = [
    plainColumn(definition, 'name', labels.name, 'primary', 'flex'),
    plainColumn(definition, 'size', labels.size, 'detail', 100),
    plainColumn(definition, 'modified', labels.modified, 'detail', 170),
    // Wide mode has no row menu: the info action is a column of its own (phone reaches it from the menu).
    {
      id: 'info',
      label: t('net.file.info'),
      mobile: 'hidden',
      width: 56,
      align: 'end',
      headerIcon: 'info',
      cell: (row: FileRow) => (
        <Pressable
          onPress={() => setPushed({ kind: 'info', row })}
          accessibilityRole="button"
          accessibilityLabel={t('net.file.info')}
        >
          <Icon name="info" size={18} />
        </Pressable>
      ),
    },
  ]
  const shown = useMemo(
    () => ({ ...table, rows: orderedFileRows(table.rows, table.sort) }),
    [table],
  )

  const groupBy: KitGroupBy<FileRow> = {
    key: () => '',
    label: () =>
      t('net.group.count', {
        name: t('net.hostbar.files').toUpperCase(),
        count: shown.rows.length,
      }),
  }

  const act = (row: FileRow): void => {
    const action = rowAction(row, caps.canDownload)
    if (action === 'open-folder') setDir(joinPath(dir, row.name))
    else if (action === 'download') download(row)
    else setPushed({ kind: 'info', row })
  }

  const address = (name: string) =>
    share === undefined
      ? null
      : {
          hostId: share.hostId,
          shareId: share.shareId,
          path: joinPath(dir, name),
        }

  const download = (row: FileRow): void => {
    const target = address(row.name)
    if (target === null) return
    downloadShareFile({ hubUrl, headers }, target, row.name).catch((err: unknown) =>
      notice({
        title: t('net.file.downloadFailed'),
        message: errorText(err),
      }),
    )
  }

  const upload = (): void => {
    pickFile().then(
      async (file) => {
        if (file === null || share === undefined) return
        if (!isEntryName(file.name)) {
          notice({
            title: t('net.file.uploadFailed'),
            message: t('net.file.badName'),
          })
          return
        }
        try {
          await uploadShareFile(
            { hubUrl, headers },
            {
              hostId: share.hostId,
              shareId: share.shareId,
              path: joinPath(dir, file.name),
            },
            file,
          )
          reload()
        } catch (err: unknown) {
          notice({
            title: t('net.file.uploadFailed'),
            message: errorText(err),
          })
        }
      },
      (err: unknown) => notice({ title: t('net.file.uploadFailed'), message: errorText(err) }),
    )
  }

  const hostLabel = hosts.find((h) => h.id === hostId)?.label ?? hostId
  const clipRow = (row: FileRow, operation: ClipOperation): void => {
    if (clipboard === null || share === undefined) return
    clipboard.setClip(
      addToClip(
        clipboard.clip,
        { hostId: share.hostId, hostLabel, shareId: share.shareId },
        operation,
        { path: joinPath(dir, row.name), name: row.name },
      ),
    )
  }
  const bar = clipboard === null ? { kind: 'hidden' as const } : pasteBar(clipboard.clip, hostId)
  const paste = (): void => {
    if (clipboard === null || clipboard.clip === null || share === undefined) return
    const request = pasteRequest(clipboard.clip, {
      hostId: share.hostId,
      shareId: share.shareId,
      dir,
    })
    if (request === null) return
    setPasting(true)
    // One explicit press starts the hub's host-to-host transfer; nothing runs from a change handler.
    actions.startTransfer(request).then(
      (done) => {
        setPasting(false)
        if (done.kind === 'started') {
          clipboard.setClip(null)
          notice({
            title: t('net.paste.started'),
            message: t('net.paste.startedHint'),
          })
          return
        }
        notice({
          title: t('net.paste.failed'),
          message: done.detail ?? done.reason,
        })
      },
      (err: unknown) => {
        setPasting(false)
        notice({ title: t('net.paste.failed'), message: errorText(err) })
      },
    )
  }

  const remove = async (row: FileRow): Promise<void> => {
    const target = address(row.name)
    if (target === null || share === undefined) return
    const ok = await confirm({
      title: t('net.file.removeTitle', { name: row.name }),
      message: row.isFolder ? t('net.file.removeFolderMessage') : t('net.file.removeMessage'),
      confirmLabel: t('net.remove'),
      destructive: true,
    })
    if (!ok) return
    try {
      const done = await actions.removeEntry(share.hostId, share.shareId, target.path)
      if (done.kind === 'refused') {
        notice({
          title: t('net.removeFailed'),
          message: t(refusalKey(done.reason)),
        })
        return
      }
      reload()
    } catch (err: unknown) {
      notice({ title: t('net.removeFailed'), message: errorText(err) })
    }
  }

  if (pushed !== null && pushed.kind === 'info' && share !== undefined) {
    return (
      <FileInfoScreen
        row={pushed.row}
        dir={dir}
        hostId={share.hostId}
        shareId={share.shareId}
        subtitle={`${share.hostLabel} · ${share.shareLabel}`}
        onClose={() => setPushed(null)}
      />
    )
  }
  if (pushed !== null && pushed.kind === 'key') {
    return (
      <HostKeyScreen
        host={pushed.host}
        onClose={() => setPushed(null)}
        onChanged={() => {
          onHostKeyChanged()
          reload()
        }}
      />
    )
  }
  if (pushed !== null && pushed.kind === 'rename' && share !== undefined) {
    const row = pushed.row
    return (
      <PromptScreen
        onClose={() => setPushed(null)}
        request={{
          title: t('net.file.renameTitle', { name: row.name }),
          label: t('net.file.renameLabel'),
          initial: row.name,
          hint: t('net.file.renameHint'),
          confirmLabel: t('net.file.rename'),
          validate: (value) =>
            renameTarget(dir, row.name, value) === null ? t('net.file.badName') : null,
          onSubmit: async (value) => {
            const to = renameTarget(dir, row.name, value)
            if (to === null) throw new Error(t('net.file.badName'))
            const done = await actions.renameEntry(
              share.hostId,
              share.shareId,
              joinPath(dir, row.name),
              to,
            )
            if (done.kind === 'refused') throw new Error(t(refusalKey(done.reason)))
            reload()
          },
        }}
      />
    )
  }

  const loadingShares = browsable.data === undefined && browsable.error === null
  const crumbs = pathSegments(dir)

  if (browsable.error !== null) {
    return (
      <View style={styles.crumbs}>
        <ReadWarning
          title={t('net.file.noAccess')}
          message={browsable.error}
          onRetry={browsable.reload}
        />
      </View>
    )
  }
  if (!loadingShares && share === undefined) {
    return (
      <View style={styles.crumbs}>
        <ReadWarning
          title={t('net.file.noHostShares')}
          message={t('net.file.noHostSharesHint')}
          tone="warning"
        />
        <ActionButton
          label={t('net.action.addShare')}
          icon="plus"
          tone="primary"
          onPress={onAddShare}
        />
      </View>
    )
  }

  const refusal = listing.kind === 'refused' ? listing : null
  const refusedHost = share === undefined ? undefined : hosts.find((h) => h.id === share.hostId)
  const refusalFix = refusal === null ? null : refusalAction(refusal.reason)

  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        {crumbs.length > 0 || caps.canUpload ? (
          <View style={styles.crumbs}>
            {crumbs.length > 0 ? (
              <ActionButton label={t('net.file.up')} onPress={() => setDir(parentOf(dir))} />
            ) : null}
            {caps.canUpload ? (
              <ActionButton label={t('net.file.upload')} icon="plus" onPress={upload} />
            ) : null}
          </View>
        ) : null}
        {refusal !== null ? (
          <View style={styles.crumbs}>
            <ReadWarning
              title={t(refusalKey(refusal.reason))}
              message={refusal.detail}
              onRetry={reload}
              tone="danger"
            />
            {refusalFix === 'confirm-fingerprint' || refusalFix === 'check-fingerprint' ? (
              refusedHost === undefined ? null : (
                <ActionButton
                  label={t(
                    refusalFix === 'confirm-fingerprint'
                      ? 'net.action.confirmFingerprint'
                      : 'net.action.checkFingerprint',
                  )}
                  tone="primary"
                  onPress={() => setPushed({ kind: 'key', host: refusedHost })}
                />
              )
            ) : refusalFix === 'fix-sign-in' ? (
              <ActionButton
                label={t('net.action.fixSignIn')}
                tone="primary"
                onPress={onFixSignIn}
              />
            ) : refusalFix === 'add-share' ? (
              <ActionButton label={t('net.action.addShare')} tone="primary" onPress={onAddShare} />
            ) : null}
          </View>
        ) : (
          <DataList
            table={shown}
            sortColumns={sortColumns}
            columns={columns}
            keyExtractor={(row: FileRow) => row.key}
            searchPlaceholder={t('net.file.search')}
            emptyText={t('net.file.noMatch')}
            state={
              loadingShares || listing.kind === 'loading'
                ? 'loading'
                : listing.kind === 'failed'
                  ? 'error'
                  : 'ready'
            }
            error={{
              message: listing.kind === 'failed' ? listing.message : '',
              onRetry: reload,
            }}
            empty={{ icon: 'archive', title: t('net.file.empty') }}
            onRowPress={act}
            groupBy={groupBy}
            renderRow={(row: FileRow, fold) => (
              <Section>
                <DataListRow
                  title={row.name}
                  subtitle={fold.detail}
                  thumbnail={{
                    glyph: row.isFolder ? 'archive' : 'scroll-text',
                  }}
                  onPress={() => act(row)}
                  menu={[
                    {
                      id: 'info',
                      label: t('net.file.info'),
                      icon: 'info',
                      onPress: () => setPushed({ kind: 'info', row }),
                    },
                    ...(caps.canDownload && !row.isFolder
                      ? [
                          {
                            id: 'download',
                            label: t('net.file.download'),
                            icon: 'download',
                            onPress: () => download(row),
                          },
                        ]
                      : []),
                    ...(clipboard !== null && listing.kind === 'listed'
                      ? [
                          {
                            id: 'copy',
                            label: t('net.clip.copy'),
                            icon: 'copy',
                            onPress: () => clipRow(row, 'copy'),
                          },
                          ...(caps.canWrite
                            ? [
                                {
                                  id: 'move',
                                  label: t('net.clip.move'),
                                  icon: 'folder-input',
                                  onPress: () => clipRow(row, 'move'),
                                },
                              ]
                            : []),
                        ]
                      : []),
                    ...(caps.canWrite
                      ? [
                          {
                            id: 'rename',
                            label: t('net.file.rename'),
                            icon: 'pencil',
                            onPress: () => setPushed({ kind: 'rename', row }),
                          },
                          {
                            id: 'remove',
                            label: t('net.remove'),
                            icon: 'trash',
                            destructive: true,
                            onPress: () => void remove(row),
                          },
                        ]
                      : []),
                  ]}
                />
              </Section>
            )}
          />
        )}
      </View>
      {bar.kind === 'ready' && share !== undefined && !share.readOnly && clipboard !== null ? (
        <PasteBar
          bar={bar}
          busy={pasting}
          onPaste={paste}
          onClear={() => clipboard.setClip(null)}
        />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  crumbs: { padding: SPACING.md, gap: SPACING.sm },
})
