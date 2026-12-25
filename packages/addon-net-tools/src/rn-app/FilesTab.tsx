/**
 * FilesTab — the file browser of ONE share, opened from the host page: walk its folders, open a file (`OpenFiles`),
 * download, and
 * upload several files at once (picked, or dropped on the list). Every row offers the same actions at every
 * width: the row's menu on a phone, an actions column and a right click on a wide window. Rename / move,
 * new folder and delete work on a share that is not read-only (the host is the caller's own, D1170); every
 * delete asks first. A refusal names its cause; an unconfirmed or changed host key leads to the trust screen.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import {
  DataList,
  DataListRow,
  KIT_WIDE_BREAKPOINT,
  KitDropZone,
  MODAL_DISMISS_SETTLE_MS,
  Section,
  useConfirm,
  useHostBack,
  useKitTheme,
  useNotice,
  Icon,
  type KitColumn,
  type KitGroupBy,
} from '@dominevo/viewer-kit'
import { useDataTable } from '@dominevo/ui-library/headless'
import { rowAction } from '../shared/file-view.js'
import { FileActions, FILE_MENU_ICON, FILE_MENU_LABEL, HAS_ACTION_SHEET } from './FileActions.js'
import { FileInfoScreen } from './FileInfoScreen.js'
import { FilePathBar, pathSteps } from './FilePathBar.js'
import { HostKeyScreen } from './HostKeyScreen.js'
import { ActionButton, ReadWarning } from './NetUi.js'
import { PasteBar } from './PasteBar.js'
import { PromptScreen } from './PromptScreen.js'
import { UploadsStrip } from './UploadsStrip.js'
import { useNetClipboard } from './NetClipboard.js'
import {
  addToClip,
  pasteBar,
  pasteRequest,
  type ClipOperation,
  type PaneTarget,
} from './net-clipboard.js'
import { useNetActions, type NetData } from './net-api.js'
import {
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
import {
  buildFileTable,
  LIST_GROUP_KEY,
  orderedFileRows,
  plainColumn,
  type FileTableLabels,
} from './net-tables.js'
import { fileListMode, fileMenu, type FileMenuEntry, type FileMenuId } from './net-file-menu.js'
import { CONTROL, ICON, RADIUS, SPACING, TYPOGRAPHY, controlHitSlop } from './net-tokens.js'
import { CAN_UPLOAD, useHostUploads } from './NetUploads.js'
import { canEditFile, type OpenFile } from './open-file.js'
import { useOpenFiles, type OpenFiles } from './OpenFiles.js'
import { ShareCard } from './ShareCard.js'
import { useFileDownload } from './use-file-download.js'
import { useRowContextMenu } from './use-row-context-menu.js'
import { useProblem } from './NetProblem.js'
import { problemOf, problemOfError } from './net-problem.js'
import { useNetLanguage, useNetT } from './use-net-t.js'

type Pushed =
  | { readonly kind: 'rename'; readonly row: FileRow }
  | { readonly kind: 'key'; readonly host: NetHostRow }
  | { readonly kind: 'info'; readonly row: FileRow }
  | { readonly kind: 'folder' }

type Listing =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | ListingState

const IS_WEB = Platform.OS === 'web'

/** A phone presents a window or the system panel only once the menu that asked for it has gone. */
function afterMenu(run: () => void): void {
  if (IS_WEB) run()
  else setTimeout(run, MODAL_DISMISS_SETTLE_MS ?? 0)
}

export function FilesTab({
  hostId,
  shareId,
  browsable,
  onScreen,
  otherPane,
  onDir,
  onTransferStarted,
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
  /** The folder a second pane shows on another machine: a row can be copied or moved there in one step. */
  readonly otherPane?: PaneTarget | null
  /** Tells the caller which folder is on view, so the other pane can send rows here. */
  readonly onDir?: (dir: string) => void
  /** A transfer between machines was started from here: the caller's transfers list reads again. */
  readonly onTransferStarted?: () => void
}): React.JSX.Element {
  const t = useNetT()
  const language = useNetLanguage()
  const actions = useNetActions()
  const confirm = useConfirm()
  const notice = useNotice()
  const problem = useProblem()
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
    download: true,
    upload: CAN_UPLOAD,
  })
  const reload = useCallback((): void => setNonce((n) => n + 1), [])
  // The queue lives above this view: a file keeps going when the view goes away.
  const uploads = useHostUploads(hostId, reload)
  const files = useOpenFiles()
  const sendDownload = useFileDownload(problem)
  const { colors } = useKitTheme()
  const wide = useWindowDimensions().width >= KIT_WIDE_BREAKPOINT
  /** The row whose actions sheet is open (wide windows). */
  const [menuRow, setMenuRow] = useState<FileRow | null>(null)

  const screenOpen = pushed !== null
  useEffect(() => {
    onScreen(screenOpen)
    return () => onScreen(false)
  }, [screenOpen, onScreen])

  // A text was saved, or saved as a copy: its row changed, or a new one is there.
  const revision = files?.revision ?? 0
  const lastRevision = useRef(revision)
  useEffect(() => {
    if (lastRevision.current === revision) return
    lastRevision.current = revision
    reload()
  }, [revision, reload])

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
        if (live) setListing({ kind: 'failed', message: t(problemOfError('open', err).bodyKey) })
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
  const rowMarker = `net-file:${hostId}/${shareId}:`
  const columns: readonly KitColumn<FileRow>[] = [
    plainColumn(definition, 'name', labels.name, 'primary', 'flex'),
    plainColumn(definition, 'size', labels.size, 'detail', 100),
    plainColumn(definition, 'modified', labels.modified, 'detail', 170),
    // The kit's table draws no row menu, so the actions are a column of their own; its marker is also how
    // a right click finds the row.
    {
      id: 'actions',
      label: t('net.file.actions'),
      mobile: 'hidden',
      width: 56,
      align: 'end',
      headerIcon: 'ellipsis',
      cell: (row: FileRow) => (
        <Pressable
          onPress={() => setMenuRow(row)}
          accessibilityRole="button"
          accessibilityLabel={t('net.file.actionsOf', { name: row.name })}
          hitSlop={controlHitSlop(CONTROL.sm)}
          testID={`${rowMarker}${row.key}`}
          style={styles.more}
        >
          <Icon name="ellipsis" size={ICON.lg} />
        </Pressable>
      ),
    },
  ]
  const shown = useMemo(
    () => ({ ...table, rows: orderedFileRows(table.rows, table.sort) }),
    [table],
  )

  const groupBy: KitGroupBy<FileRow> = {
    key: () => LIST_GROUP_KEY,
    label: () =>
      t('net.group.count', {
        name: t('net.hostbar.files').toUpperCase(),
        count: shown.rows.length,
      }),
  }

  const act = (row: FileRow): void => {
    const action = rowAction(row, caps.canDownload)
    if (action === 'open-folder') setDir(joinPath(dir, row.name))
    else if (action === 'download' && files !== null) withFile(row, (open, file) => open.open(file))
    else if (action === 'download') download(row)
    else setPushed({ kind: 'info', row })
  }

  const address = (name: string) =>
    share === undefined
      ? null
      : { hostId: share.hostId, shareId: share.shareId, path: joinPath(dir, name) }

  const download = (row: FileRow): void => {
    const target = address(row.name)
    if (target !== null) void sendDownload({ address: target, name: row.name, size: row.size })
  }

  /** The row as a file to open, or `null` where files are only downloaded. */
  const fileOf = (row: FileRow): OpenFile | null => {
    const target = address(row.name)
    if (files === null || share === undefined || target === null || row.isFolder) return null
    return {
      address: target,
      name: row.name,
      size: row.size,
      modifiedAt: row.modifiedAt,
      permissions: row.permissions,
      hostLabel: share.hostLabel,
      shareLabel: share.shareLabel,
      readOnly: share.readOnly,
    }
  }
  const withFile = (row: FileRow, run: (open: OpenFiles, file: OpenFile) => void): void => {
    const file = fileOf(row)
    if (files !== null && file !== null) run(files, file)
  }

  const upload = (): void => {
    if (share === undefined || uploads === null) return
    uploads.pick({ hostId: share.hostId, shareId: share.shareId }, dir)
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
  useEffect(() => {
    onDir?.(dir)
  }, [dir, onDir])
  const other =
    otherPane !== undefined && otherPane !== null && otherPane.hostId !== hostId ? otherPane : null
  const sendOther = (row: FileRow, operation: ClipOperation): void => {
    if (other === null || share === undefined) return
    const request = pasteRequest(
      addToClip(null, { hostId: share.hostId, hostLabel, shareId: share.shareId }, operation, {
        path: joinPath(dir, row.name),
        name: row.name,
      }),
      other,
    )
    if (request === null) return
    // One explicit menu press starts the hub's host-to-host transfer; its progress is in the transfers list.
    actions.startTransfer(request).then(
      (done) => {
        if (done.kind === 'started') return onTransferStarted?.()
        problem(problemOf('paste', done.reason, done.detail ?? null))
      },
      (err: unknown) => problem(problemOfError('paste', err)),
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
          onTransferStarted?.()
          notice({ title: t('net.paste.started'), message: t('net.paste.startedHint') })
          return
        }
        problem(problemOf('paste', done.reason, done.detail ?? null))
      },
      (err: unknown) => {
        setPasting(false)
        problem(problemOfError('paste', err))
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
        problem(problemOf('remove', done.reason, null))
        return
      }
      reload()
    } catch (err: unknown) {
      problem(problemOfError('remove', err))
    }
  }

  const menuOf = (row: FileRow): readonly FileMenuEntry[] => {
    const file = row.kind === 'file' ? fileOf(row) : null
    return fileMenu({
      isFolder: row.isFolder,
      canOpen: file !== null,
      canShare: file !== null && files?.sharing.canShare(file) === true,
      canEdit: file !== null && canEditFile(file),
      canDownload: caps.canDownload,
      canWrite: caps.canWrite,
      clipboard: clipboard !== null && listing.kind === 'listed',
      otherPane: other !== null && listing.kind === 'listed',
    })
  }
  const runAction = (row: FileRow, id: FileMenuId): void => {
    switch (id) {
      case 'open':
        return afterMenu(() => withFile(row, (open, file) => open.open(file)))
      case 'share':
        return afterMenu(() => withFile(row, (open, file) => open.sharing.send(file)))
      case 'edit':
        return withFile(row, (open, file) => open.edit(file))
      case 'info':
        return setPushed({ kind: 'info', row })
      case 'download':
        return download(row)
      case 'copy':
        return clipRow(row, 'copy')
      case 'move':
        return clipRow(row, 'move')
      case 'copyOther':
        return sendOther(row, 'copy')
      case 'moveOther':
        return sendOther(row, 'move')
      case 'rename':
        return setPushed({ kind: 'rename', row })
      case 'remove':
        return void remove(row)
    }
  }
  // A right click opens the same actions as the column (web and desktop; a phone has no such event).
  useRowContextMenu(rowMarker, IS_WEB && HAS_ACTION_SHEET && pushed === null, (key) => {
    const row = rows.find((r) => r.key === key)
    if (row !== undefined) setMenuRow(row)
  })

  if (pushed !== null && pushed.kind === 'folder' && share !== undefined) {
    return (
      <PromptScreen
        onClose={() => setPushed(null)}
        request={{
          title: t('net.file.newFolder'),
          label: t('net.file.newFolderLabel'),
          initial: '',
          hint: t('net.file.newFolderHint'),
          confirmLabel: t('net.file.newFolderCreate'),
          validate: (value) => (isEntryName(value) ? null : t('net.file.badFolderName')),
          onSubmit: async (value) => {
            if (!isEntryName(value)) throw new Error(t('net.file.badFolderName'))
            const done = await actions.makeFolder(
              share.hostId,
              share.shareId,
              joinPath(dir, value.trim()),
            )
            if (done.kind === 'refused') throw new Error(t(refusalKey(done.reason)))
            reload()
          },
        }}
      />
    )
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

  const listMode = fileListMode(wide, HAS_ACTION_SHEET)
  const list = (
    <DataList
      table={shown}
      sortColumns={sortColumns}
      columns={columns}
      mode={listMode}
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
      error={{ message: listing.kind === 'failed' ? listing.message : '', onRetry: reload }}
      empty={{ icon: 'archive', title: t('net.file.empty') }}
      onRowPress={act}
      groupBy={groupBy}
      renderRow={(row: FileRow, fold) => (
        <Section>
          <DataListRow
            title={row.name}
            subtitle={fold.detail}
            thumbnail={{ glyph: row.isFolder ? 'folder' : 'file' }}
            onPress={() => act(row)}
            menu={menuOf(row).map((entry) => ({
              id: entry.id,
              label: t(FILE_MENU_LABEL[entry.id], { host: other?.hostLabel ?? '' }),
              icon: FILE_MENU_ICON[entry.id],
              destructive: entry.destructive,
              onPress: () => runAction(row, entry.id),
            }))}
          />
        </Section>
      )}
    />
  )
  const sent = files?.sharing.share?.address
  const shareCard =
    files !== null && sent !== undefined && sent.hostId === hostId && sent.shareId === shareId ? (
      <ShareCard sharing={files.sharing} />
    ) : null
  const dropTarget = share === undefined ? null : { hostId: share.hostId, shareId: share.shareId }
  // Files dragged from the computer land in the folder on screen (web and desktop; a plain wrapper on a phone).
  const dropList =
    typeof KitDropZone === 'function' &&
    uploads !== null &&
    caps.canUpload &&
    dropTarget !== null ? (
      <KitDropZone style={styles.fill} onFiles={(dropped) => uploads.add(dropTarget, dir, dropped)}>
        {({ active }) => (
          <View style={styles.fill}>
            {list}
            {active ? (
              <View
                pointerEvents="none"
                style={[
                  styles.drop,
                  { borderColor: colors.primary, backgroundColor: colors.surface },
                ]}
              >
                <Icon name="upload" size={ICON.lg} color={colors.primary} />
                <Text style={[styles.dropText, { color: colors.foreground }]}>
                  {t('net.file.dropHere', {
                    folder: crumbs[crumbs.length - 1] ?? share?.shareLabel ?? '',
                  })}
                </Text>
              </View>
            ) : null}
          </View>
        )}
      </KitDropZone>
    ) : (
      list
    )

  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        {wide ? shareCard : null}
        <View style={styles.bar}>
          <FilePathBar steps={pathSteps(share?.shareLabel ?? '', crumbs)} onOpen={setDir} />
          <View style={styles.barActions}>
            {caps.canWrite && refusal === null ? (
              <ActionButton
                label={t('net.file.newFolder')}
                icon="folder-plus"
                onPress={() => setPushed({ kind: 'folder' })}
              />
            ) : null}
            {caps.canUpload && refusal === null ? (
              <ActionButton
                label={t('net.file.upload')}
                icon="upload"
                tone="primary"
                onPress={upload}
              />
            ) : null}
          </View>
        </View>
        {wide ? null : shareCard}
        {uploads === null ? null : (
          <UploadsStrip
            items={uploads.items}
            onCancel={uploads.cancel}
            onRetry={uploads.retry}
            onReplace={uploads.replace}
            onCopy={uploads.copy}
            onDismiss={uploads.dismiss}
            onClear={uploads.clear}
          />
        )}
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
          dropList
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
      <FileActions
        name={menuRow?.name ?? null}
        entries={menuRow === null ? [] : menuOf(menuRow)}
        {...(other === null ? {} : { otherLabel: other.hostLabel })}
        onAction={(id) => {
          if (menuRow !== null) runAction(menuRow, id)
        }}
        onClose={() => setMenuRow(null)}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  crumbs: { padding: SPACING.md, gap: SPACING.sm },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: SPACING.md,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.sm,
  },
  barActions: { flexDirection: 'row', gap: SPACING.sm, flexGrow: 1, justifyContent: 'flex-end' },
  more: { width: CONTROL.sm, height: CONTROL.sm, alignItems: 'center', justifyContent: 'center' },
  drop: {
    position: 'absolute',
    top: SPACING.md,
    left: SPACING.md,
    right: SPACING.md,
    bottom: SPACING.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.md,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderRadius: RADIUS.lg,
    opacity: 0.94,
  },
  dropText: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.medium },
})
