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
import { ActionButton, Block, BlockSkeleton, CardRow, Muted, SectionRoot } from './NcUi.js'
import { fileThumbPath } from './artifact-files.js'
import { formatBytes } from './inbox-gallery.js'
import { exportActions, fileActions, type ExportRow } from './exports-model.js'
import { useExportsRead, useExportsWrites } from './exports-api.js'
import { errorText, type NcCamera } from './nc-model.js'
import type { NcData } from './nc-api.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

const THUMB = 56

export interface ExportsPageProps {
  readonly isAdmin: boolean
  readonly cameras: NcData<readonly NcCamera[]>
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
  const [viewing, setViewing] = useState<{ readonly id: string; readonly url: string } | null>(null)
  const cameraName = (id: number): string =>
    cameras.data?.find((c) => c.id === id)?.name ?? String(id)

  const deliver = async (url: string, fileName: string, mime: string): Promise<void> => {
    const headers = authHeaders(url)
    const done = await download({
      url,
      fileName,
      mime,
      ...(headers === undefined ? {} : { headers }),
    })
    if (!done) notice({ title: t('app.activity.downloadFailed') })
  }
  const resolveExport = async (exportId: string): Promise<string | null> => {
    try {
      return hubUrl(await writes.linkOf(exportId))
    } catch {
      notice({ title: t('app.activity.exportLink') })
      return null
    }
  }
  const open = async (exportId: string): Promise<void> => {
    const url = await resolveExport(exportId)
    if (url !== null) setViewing({ id: exportId, url })
  }
  const removeExport = async (exportId: string): Promise<void> => {
    const ok = await confirm({
      title: t('app.activity.deleteExportTitle'),
      message: t('app.activity.deleteExportMessage'),
      confirmLabel: t('app.activity.delete'),
      destructive: true,
    })
    if (!ok) return
    try {
      await writes.deleteExport(exportId)
      setViewing(null)
      read.reload()
    } catch (err) {
      notice({ title: t('app.activity.deleteFailed'), message: errorText(err) })
    }
  }
  const removeFile = async (artifactId: string): Promise<void> => {
    const ok = await confirm({
      title: t('app.activity.deleteFileTitle'),
      message: t('app.activity.deleteFileMessage'),
      confirmLabel: t('app.activity.delete'),
      destructive: true,
    })
    if (!ok) return
    try {
      if (await writes.deleteFile(artifactId)) read.reload()
      else notice({ title: t('app.activity.deleteRefused') })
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
            <Block title={t('app.exports.title')}>
              {rows.map((row, i) => (
                <CardRow key={row.id} first={i === 0}>
                  <ExportCard
                    row={row}
                    isAdmin={isAdmin}
                    cameraName={cameraName}
                    onOpen={(id) => void open(id)}
                    onDownload={async (id) => {
                      const url = await resolveExport(id)
                      if (url !== null) await deliver(url, `${id}.mp4`, 'video/mp4')
                    }}
                    onRemoveExport={(id) => void removeExport(id)}
                    onRemoveFile={(id) => void removeFile(id)}
                  />
                </CardRow>
              ))}
            </Block>
          )}
        </>
      )}
      {viewing === null ? null : (
        <ExportViewer
          url={viewing.url}
          exportId={viewing.id}
          isAdmin={isAdmin}
          onDownload={() => void deliver(viewing.url, `${viewing.id}.mp4`, 'video/mp4')}
          onRemove={() => void removeExport(viewing.id)}
          onClose={() => setViewing(null)}
        />
      )}
    </SectionRoot>
  )
}

function ExportCard({
  row,
  isAdmin,
  cameraName,
  onOpen,
  onDownload,
  onRemoveExport,
  onRemoveFile,
}: {
  readonly row: ExportRow
  readonly isAdmin: boolean
  readonly cameraName: (id: number) => string
  readonly onOpen: (exportId: string) => void
  readonly onDownload: (exportId: string) => Promise<void>
  readonly onRemoveExport: (exportId: string) => void
  readonly onRemoveFile: (artifactId: string) => void
}): React.JSX.Element {
  const t = useNcT()
  const language = useNcLanguage()
  const { colors } = useKitTheme()
  const when = new Date(row.atMs).toLocaleString(language)
  if (row.kind === 'export') {
    const { record } = row
    const can = exportActions(record, isAdmin)
    return (
      <View style={styles.card} testID={`nc-export-${record.id}`}>
        <View style={styles.head}>
          <Glyph icon="film" />
          <View style={styles.text}>
            <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
              {t('app.activity.exportCaption')} · {cameraName(record.deviceId)}
            </Text>
            <Text style={[styles.meta, { color: colors.foregroundSubtle }]} numberOfLines={2}>
              {t(`app.activity.exportState.${record.state}`)} · {when}
              {record.fileBytes === null ? '' : ` · ${formatBytes(record.fileBytes)}`}
            </Text>
          </View>
        </View>
        <View style={styles.actions}>
          {can.open ? (
            <ActionButton
              label={t('app.exports.open')}
              icon="play"
              onPress={() => onOpen(record.id)}
            />
          ) : null}
          {can.download ? (
            <ActionButton
              label={t('app.activity.download')}
              icon="download"
              onPress={() => void onDownload(record.id)}
            />
          ) : null}
          {can.remove ? (
            <ActionButton
              label={t('app.activity.delete')}
              icon="trash"
              tone="danger"
              onPress={() => onRemoveExport(record.id)}
            />
          ) : null}
        </View>
      </View>
    )
  }
  const { file } = row
  return (
    <View style={styles.card} testID={`nc-file-${file.id}`}>
      <View style={styles.head}>
        <FileThumb path={fileThumbPath(file)} />
        <View style={styles.text}>
          <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
            {t(`app.activity.fileKind.${file.kind}`)}
            {file.deviceId === null ? '' : ` · ${cameraName(file.deviceId)}`}
          </Text>
          <Text style={[styles.meta, { color: colors.foregroundSubtle }]} numberOfLines={2}>
            {when} · {formatBytes(file.sizeBytes)}
          </Text>
        </View>
      </View>
      {fileActions(isAdmin).remove ? (
        <View style={styles.actions}>
          <ActionButton
            label={t('app.activity.delete')}
            icon="trash"
            tone="danger"
            onPress={() => onRemoveFile(file.id)}
          />
        </View>
      ) : null}
    </View>
  )
}

function Glyph({ icon }: { readonly icon: string }): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={[styles.thumb, styles.thumbEmpty, { backgroundColor: colors.neutralFill }]}>
      <Icon name={icon} size={22} color={colors.foregroundSubtle} />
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
  url,
  exportId,
  isAdmin,
  onDownload,
  onRemove,
  onClose,
}: {
  readonly url: string
  readonly exportId: string
  readonly isAdmin: boolean
  readonly onDownload: () => void
  readonly onRemove: () => void
  readonly onClose: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const notice = useNotice()
  const authHeaders = useAuthHeaders()
  const headers = authHeaders(url)
  const media: ViewerMedia = {
    kind: 'video',
    url,
    ...(headers === undefined ? {} : { headers }),
  }
  return (
    <MediaViewer
      visible
      title={t('app.activity.exportCaption')}
      media={media}
      metaRows={[]}
      actions={
        <View style={styles.viewerActions}>
          <ViewerButton icon="download" label={t('app.activity.download')} color={colors.foreground} onPress={onDownload} />
          {isAdmin ? (
            <ViewerButton icon="trash-2" label={t('app.activity.delete')} color={colors.danger} onPress={onRemove} />
          ) : null}
        </View>
      }
      accent={colors.background}
      mediaId={exportId}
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
  card: { gap: SPACING.md, flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  text: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  meta: { fontSize: TYPOGRAPHY.size.sm },
  thumb: { width: THUMB, height: THUMB, borderRadius: RADIUS.lg },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  viewerActions: { flexDirection: 'row', gap: SPACING.xl, alignItems: 'center' },
})
