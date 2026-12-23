/**
 * ExportsPage — Settings → "Exports and files" (planning#1426, admin): the recording exports and the
 * timelapse / summary files the History inbox does not carry. Open and download a ready export in the kit's
 * `MediaViewer`, delete with the old rules (`exports-model`). Four states: loading, failed with retry, empty,
 * filled; a half that could not be read is named above the list.
 */
import React, { useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  Icon,
  MediaViewer,
  useAuthHeaders,
  useConfirm,
  useHubUrl,
  useKitTheme,
  useMediaDownload,
  useNotice,
  type ViewerMedia,
} from '@dominevo/viewer-kit'
import { ErrorState } from './kit24.js'
import { Block, BlockSkeleton, CardRow, Muted, SectionRoot } from './NcUi.js'
import { fileThumbPath } from './artifact-files.js'
import { formatBytes } from './inbox-gallery.js'
import {
  exportActions,
  failureReason,
  fileActions,
  viewerKindOf,
  type ExportActions,
  type ExportRow,
} from './exports-model.js'
import { useExportsRead, useExportsWrites } from './exports-api.js'
import { errorText, type NcCamera } from './nc-model.js'
import type { NcData } from './nc-api.js'
import { CONTROL, RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

const THUMB = 48

export interface ExportsPageProps {
  readonly isAdmin: boolean
  readonly cameras: NcData<readonly NcCamera[]>
}

/** What the viewer shows and what a download saves, for one row. */
interface Target {
  readonly title: string
  readonly kind: 'video' | 'image'
  readonly url: string
  readonly fileName: string
  readonly mime: string
  readonly mediaId: string
}

export function ExportsPage({ isAdmin, cameras }: ExportsPageProps): React.JSX.Element {
  const t = useNcT()
  const read = useExportsRead()
  const writes = useExportsWrites()
  const confirm = useConfirm()
  const notice = useNotice()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const download = useMediaDownload()
  const [viewing, setViewing] = useState<{
    readonly row: ExportRow
    readonly target: Target
  } | null>(null)
  const cameraName = (id: number): string =>
    cameras.data?.find((c) => c.id === id)?.name ?? String(id)

  const targetOf = async (row: ExportRow): Promise<Target | null> => {
    if (row.kind === 'file') {
      const { file } = row
      return {
        title: t(`app.activity.fileKind.${file.kind}`),
        kind: viewerKindOf(file),
        url: hubUrl(file.downloadPath),
        fileName: file.id,
        mime: file.mime,
        mediaId: file.id,
      }
    }
    try {
      return {
        title: t('app.activity.exportCaption'),
        kind: 'video',
        url: hubUrl(await writes.linkOf(row.record.id)),
        fileName: `${row.record.id}.mp4`,
        mime: 'video/mp4',
        mediaId: row.record.id,
      }
    } catch {
      notice({ title: t('app.activity.exportLink') })
      return null
    }
  }
  const deliver = async (target: Target): Promise<void> => {
    const headers = authHeaders(target.url)
    const done = await download({
      url: target.url,
      fileName: target.fileName,
      mime: target.mime,
      ...(headers === undefined ? {} : { headers }),
    })
    if (!done) notice({ title: t('app.activity.downloadFailed') })
  }
  const open = async (row: ExportRow): Promise<void> => {
    const target = await targetOf(row)
    if (target !== null) setViewing({ row, target })
  }
  const save = async (row: ExportRow): Promise<void> => {
    const target = await targetOf(row)
    if (target !== null) await deliver(target)
  }
  const remove = async (row: ExportRow): Promise<void> => {
    const isExport = row.kind === 'export'
    const ok = await confirm({
      title: t(isExport ? 'app.activity.deleteExportTitle' : 'app.activity.deleteFileTitle'),
      message: t(isExport ? 'app.activity.deleteExportMessage' : 'app.activity.deleteFileMessage'),
      confirmLabel: t('app.activity.delete'),
      destructive: true,
    })
    if (!ok) return
    try {
      if (row.kind === 'export') await writes.deleteExport(row.record.id)
      else if (!(await writes.deleteFile(row.file.id))) {
        notice({ title: t('app.activity.deleteRefused') })
        return
      }
      setViewing(null)
      read.reload()
    } catch (err) {
      notice({ title: t('app.activity.deleteFailed'), message: errorText(err) })
    }
  }

  const rows = read.data?.rows ?? []
  return (
    <SectionRoot title={t('app.exports.title')} subtitle={t('app.exports.hint')}>
      {read.data === undefined && read.error === null ? (
        <View testID="nc-exports-loading">
          <BlockSkeleton />
        </View>
      ) : read.data === undefined ? (
        <ErrorState
          title={t('app.exports.loadFailed')}
          body={read.error ?? ''}
          onRetry={read.reload}
          testID="nc-exports-failed"
        />
      ) : (
        <>
          {read.data.failed.length === 0 ? null : (
            <Muted
              text={t('app.exports.partFailed', {
                what: read.data.failed.map((p) => t(`app.exports.part.${p}`)).join(', '),
              })}
            />
          )}
          {rows.length === 0 ? (
            <EmptyState
              icon="film"
              title={t('app.exports.empty')}
              body={t('app.exports.emptyBody')}
              testID="nc-exports-empty"
            />
          ) : (
            <Block>
              {rows.map((row, i) => (
                <CardRow key={row.id} first={i === 0}>
                  <ExportLine
                    row={row}
                    can={
                      row.kind === 'export'
                        ? exportActions(row.record, isAdmin)
                        : fileActions(isAdmin)
                    }
                    cameraName={cameraName}
                    onOpen={() => void open(row)}
                    onDownload={() => void save(row)}
                    onRemove={() => void remove(row)}
                  />
                </CardRow>
              ))}
            </Block>
          )}
        </>
      )}
      {viewing === null ? null : (
        <ExportViewer
          target={viewing.target}
          canRemove={
            viewing.row.kind === 'export'
              ? exportActions(viewing.row.record, isAdmin).remove
              : fileActions(isAdmin).remove
          }
          onDownload={() => void deliver(viewing.target)}
          onRemove={() => void remove(viewing.row)}
          onClose={() => setViewing(null)}
        />
      )}
    </SectionRoot>
  )
}

/** One line: picture, title and facts, then the quiet icon buttons at the end. A tap on the line opens. */
function ExportLine({
  row,
  can,
  cameraName,
  onOpen,
  onDownload,
  onRemove,
}: {
  readonly row: ExportRow
  readonly can: ExportActions
  readonly cameraName: (id: number) => string
  readonly onOpen: () => void
  readonly onDownload: () => void
  readonly onRemove: () => void
}): React.JSX.Element {
  const t = useNcT()
  const language = useNcLanguage()
  const { colors } = useKitTheme()
  const when = new Date(row.atMs).toLocaleString(language)
  const isExport = row.kind === 'export'
  const camera =
    row.kind === 'export'
      ? cameraName(row.record.deviceId)
      : row.file.deviceId === null
        ? undefined
        : cameraName(row.file.deviceId)
  const title =
    (isExport ? t('app.activity.exportCaption') : t(`app.activity.fileKind.${row.file.kind}`)) +
    (camera === undefined ? '' : ` · ${camera}`)
  const facts = isExport
    ? [
        t(`app.activity.exportState.${row.record.state}`),
        when,
        ...(row.record.fileBytes === null ? [] : [formatBytes(row.record.fileBytes)]),
      ]
    : [when, formatBytes(row.file.sizeBytes)]
  const reason = isExport ? failureReason(row.record) : undefined
  const id = isExport ? row.record.id : row.file.id
  return (
    <View style={styles.line} testID={`nc-${row.kind}-${id}`}>
      <Pressable
        onPress={can.open ? onOpen : undefined}
        disabled={!can.open}
        accessibilityRole={can.open ? 'button' : undefined}
        accessibilityLabel={can.open ? `${t('app.exports.open')} ${title}` : undefined}
        style={styles.main}
      >
        {row.kind === 'file' ? <FileThumb path={fileThumbPath(row.file)} /> : <Glyph icon="film" />}
        <View style={styles.text}>
          <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={2}>
            {title}
          </Text>
          <Text style={[styles.meta, { color: colors.foregroundSubtle }]} numberOfLines={2}>
            {facts.join(' · ')}
          </Text>
          {reason === undefined ? null : (
            <Text style={[styles.meta, { color: colors.danger }]} numberOfLines={2}>
              {reason}
            </Text>
          )}
        </View>
      </Pressable>
      <View style={styles.icons}>
        {can.open ? (
          <RowIcon
            icon="play"
            label={t('app.exports.open')}
            color={colors.foregroundMuted}
            onPress={onOpen}
          />
        ) : null}
        {can.download ? (
          <RowIcon
            icon="download"
            label={t('app.activity.download')}
            color={colors.foregroundMuted}
            onPress={onDownload}
          />
        ) : null}
        {can.remove ? (
          <RowIcon
            icon="trash"
            label={t('app.activity.delete')}
            color={colors.danger}
            onPress={onRemove}
          />
        ) : null}
      </View>
    </View>
  )
}

/** A quiet icon button at the end of a line, at touch size. */
function RowIcon({
  icon,
  label,
  color,
  onPress,
}: {
  readonly icon: string
  readonly label: string
  readonly color: string
  readonly onPress: () => void
}): React.JSX.Element {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.icon}
    >
      <Icon name={icon} size={20} color={color} />
    </Pressable>
  )
}

function Glyph({ icon }: { readonly icon: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={[styles.thumb, styles.thumbEmpty, { backgroundColor: colors.neutralFill }]}>
      <Icon name={icon} size={20} color={colors.foregroundSubtle} />
    </View>
  )
}

/** A file's still, or its video's poster; a glyph when it has none or the bytes are gone. */
function FileThumb({ path }: { readonly path: string | null }): React.JSX.Element {
  const { colors } = useKitTheme()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const [broken, setBroken] = useState(false)
  if (path === null || broken) return <Glyph icon="film" />
  const uri = hubUrl(path)
  const headers = authHeaders(uri)
  return (
    <Image
      source={{ uri, ...(headers === undefined ? {} : { headers }) }}
      style={[styles.thumb, { backgroundColor: colors.neutralFill }]}
      resizeMode="cover"
      onError={() => setBroken(true)}
      accessibilityIgnoresInvertColors
    />
  )
}

function ExportViewer({
  target,
  canRemove,
  onDownload,
  onRemove,
  onClose,
}: {
  readonly target: Target
  readonly canRemove: boolean
  readonly onDownload: () => void
  readonly onRemove: () => void
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const notice = useNotice()
  const authHeaders = useAuthHeaders()
  const headers = authHeaders(target.url)
  const media: ViewerMedia = {
    kind: target.kind,
    url: target.url,
    ...(headers === undefined ? {} : { headers }),
  }
  return (
    <MediaViewer
      visible
      title={target.title}
      media={media}
      metaRows={[]}
      actions={
        <View style={styles.viewerActions}>
          <ViewerButton
            icon="download"
            label={t('app.activity.download')}
            color={colors.foreground}
            onPress={onDownload}
          />
          {canRemove ? (
            <ViewerButton
              icon="trash-2"
              label={t('app.activity.delete')}
              color={colors.danger}
              onPress={onRemove}
            />
          ) : null}
        </View>
      }
      accent={colors.background}
      mediaId={target.mediaId}
      onMediaError={() => notice({ title: t('app.activity.playFailed') })}
      closeLabel={t('app.close')}
      onClose={onClose}
    />
  )
}

function ViewerButton({
  icon,
  label,
  color,
  onPress,
}: {
  readonly icon: string
  readonly label: string
  readonly color: string
  readonly onPress: () => void
}): React.JSX.Element {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" accessibilityLabel={label}>
      <Icon name={icon} size={20} color={color} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  line: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.lg, minWidth: 0 },
  text: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  meta: { fontSize: TYPOGRAPHY.size.sm },
  thumb: { width: THUMB, height: THUMB, borderRadius: RADIUS.lg },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  icons: { flexDirection: 'row', alignItems: 'center' },
  icon: { width: CONTROL.lg, height: CONTROL.lg, alignItems: 'center', justifyContent: 'center' },
  viewerActions: { flexDirection: 'row', gap: SPACING.xl, alignItems: 'center' },
})
