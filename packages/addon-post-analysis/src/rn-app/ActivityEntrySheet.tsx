/**
 * ActivityEntrySheet — what a tap on a timeline card opens: every detail of the entry and the strip of its
 * files. A file plays in the host's `MediaViewer`; download and share go through `useMediaDownload`; delete
 * asks first. An administrator may delete any file; anyone else only the files of their own deliveries (the
 * hub refuses the rest, and the refusal is said). While the viewer is open the sheet is not drawn, so two
 * modals never stack.
 */
import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import {
  Icon,
  MediaViewer,
  useAuthHeaders,
  useCapClient,
  useConfirm,
  useHubUrl,
  useKitTheme,
  useMediaDownload,
  useNotice,
  type ViewerMedia,
} from '@dominevo/viewer-kit'
import { z } from 'zod'
import { callNcAction } from './nc-api.js'
import { errorText } from './nc-model.js'
import { ActionButton, CardRow, Muted, Primary } from './NcUi.js'
import { SheetFrame } from './SheetFrame.js'
import { FileTile } from './ActivityThumb.js'
import { fileNameOf, type ActivityFile, type ActivityItem } from './activity-model.js'
import { SPACING } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

const DeleteAnswerSchema = z.object({ deleted: z.boolean(), removedIds: z.array(z.string()) })
const ExportLinkSchema = z.object({ url: z.string().min(1) })

export interface ActivityEntryNames {
  /** The camera, or the bucket a post belongs to. */
  readonly camera: string
  readonly cameraLabelKey: 'app.activity.detail.camera' | 'app.activity.detail.bucket'
  readonly target: string | undefined
  readonly title: string
}

type Viewing = { readonly kind: 'file'; readonly file: ActivityFile } | { readonly kind: 'export' }

export function ActivityEntrySheet({
  item,
  names,
  isAdmin,
  onClose,
  onChanged,
}: {
  readonly item: ActivityItem
  readonly names: ActivityEntryNames
  readonly isAdmin: boolean
  readonly onClose: () => void
  /** A file was deleted: the timeline reads again. */
  readonly onChanged: () => void
}): React.JSX.Element {
  const t = useNcT()
  const language = useNcLanguage()
  const { colors } = useKitTheme()
  const client = useCapClient()
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const download = useMediaDownload()
  const confirm = useConfirm()
  const notice = useNotice()
  const [viewing, setViewing] = useState<Viewing | null>(null)
  const [exportUrl, setExportUrl] = useState<string | null>(null)
  const when = (ms: number): string => new Date(ms).toLocaleString(language)
  const exportRecord = item.export

  /** Who may try: an administrator always; the person only a file that rode one of their own deliveries. */
  const canDelete = (isAdmin || (item.type === 'delivery' && !item.fileOnly)) && viewing?.kind === 'file'

  const openExport = async (): Promise<void> => {
    if (exportRecord === undefined) return
    try {
      const link = ExportLinkSchema.parse(
        await client.query('recordingExport', 'getDownloadUrl', { exportId: exportRecord.id }),
      )
      setExportUrl(hubUrl(link.url))
      setViewing({ kind: 'export' })
    } catch {
      notice({ title: t('app.activity.exportLink') })
    }
  }

  const deliver = async (url: string, fileName: string, mime: string): Promise<void> => {
    const headers = authHeaders(url)
    const done = await download({ url, fileName, mime, ...(headers === undefined ? {} : { headers }) })
    if (!done) notice({ title: t('app.activity.downloadFailed') })
  }

  const removeFile = async (file: ActivityFile): Promise<void> => {
    const ok = await confirm({
      title: t('app.activity.deleteFileTitle'),
      message: t('app.activity.deleteFileMessage'),
      confirmLabel: t('app.activity.delete'),
      destructive: true,
    })
    if (!ok) return
    try {
      const answer = await callNcAction(client, 'nc.deleteArtifact', { artifactId: file.id }, DeleteAnswerSchema)
      if (!answer.deleted) {
        notice({ title: t('app.activity.deleteRefused') })
        return
      }
      setViewing(null)
      onChanged()
      onClose()
    } catch (err) {
      notice({ title: t('app.activity.deleteFailed'), message: errorText(err) })
    }
  }

  const removeExport = async (): Promise<void> => {
    if (exportRecord === undefined) return
    const ok = await confirm({
      title: t('app.activity.deleteExportTitle'),
      message: t('app.activity.deleteExportMessage'),
      confirmLabel: t('app.activity.delete'),
      destructive: true,
    })
    if (!ok) return
    try {
      await client.mutate('recordingExport', 'deleteExport', { exportId: exportRecord.id })
      setViewing(null)
      onChanged()
      onClose()
    } catch (err) {
      notice({ title: t('app.activity.deleteFailed'), message: errorText(err) })
    }
  }

  if (viewing !== null) {
    const file = viewing.kind === 'file' ? viewing.file : undefined
    const url = file === undefined ? exportUrl : hubUrl(file.downloadPath)
    const headers = url === null ? undefined : authHeaders(url)
    const media: ViewerMedia =
      url === null
        ? { kind: 'unavailable', message: t('app.activity.exportLink'), severity: 'danger' }
        : file?.mediaType === 'audio'
          ? { kind: 'unavailable', message: t('app.activity.audioOnly'), severity: 'muted' }
          : file !== undefined && (file.mediaType === 'image' || file.mediaType === 'gif')
            ? { kind: 'image', url, ...(headers === undefined ? {} : { headers }) }
            : { kind: 'video', url, ...(headers === undefined ? {} : { headers }) }
    const mime = file?.mime ?? 'video/mp4'
    const fileName = file === undefined ? `${exportRecord?.id ?? 'export'}.mp4` : fileNameOf(file)
    return (
      <MediaViewer
        visible
        title={names.title}
        media={media}
        metaRows={[
          { key: 'when', label: t('app.activity.detail.when'), value: when(item.atMs) },
          { key: 'camera', label: t(names.cameraLabelKey), value: names.camera },
          ...(item.ruleName === undefined
            ? []
            : [{ key: 'rule', label: t('app.activity.detail.rule'), value: item.ruleName }]),
        ]}
        actions={
          <View style={styles.actions}>
            {url === null ? null : (
              <ViewerButton
                icon="download"
                label={t('app.activity.download')}
                color={colors.foreground}
                onPress={() => void deliver(url, fileName, mime)}
              />
            )}
            {(canDelete && file !== undefined) || (viewing.kind === 'export' && isAdmin) ? (
              <ViewerButton
                icon="trash-2"
                label={t('app.activity.delete')}
                color={colors.danger}
                onPress={() => void (file === undefined ? removeExport() : removeFile(file))}
              />
            ) : null}
          </View>
        }
        accent={colors.background}
        mediaId={file?.id ?? exportRecord?.id ?? item.id}
        onMediaError={() => notice({ title: t('app.activity.playFailed') })}
        closeLabel={t('app.close')}
        onClose={() => setViewing(null)}
      />
    )
  }

  return (
    <SheetFrame title={names.title} subtitle={when(item.atMs)} testID="nc-activity-entry" onClose={onClose}>
      {item.body === undefined ? null : (
        <CardRow first>
          <Primary text={item.body} />
        </CardRow>
      )}
      <Fact label={t('app.activity.detail.kind')} value={kindText(item, t)} />
      {item.type === 'export' ? null : <Fact label={t(names.cameraLabelKey)} value={names.camera} />}
      {item.type === 'export' ? <Fact label={t('app.activity.detail.camera')} value={names.camera} /> : null}
      {item.ruleName === undefined ? null : (
        <Fact label={t('app.activity.detail.rule')} value={item.ruleName} />
      )}
      {names.target === undefined ? null : (
        <Fact label={t('app.activity.detail.sentTo')} value={names.target} />
      )}
      <Fact label={t('app.activity.detail.status')} value={statusText(item, t)} />
      {item.endMs === undefined ? null : (
        <Fact label={t('app.activity.detail.until')} value={when(item.endMs)} />
      )}
      {exportRecord === undefined ? null : (
        <>
          <Fact label={t('app.activity.detail.profile')} value={exportRecord.profile} />
          {exportRecord.fileBytes === null ? null : (
            <Fact label={t('app.activity.detail.size')} value={bytesText(exportRecord.fileBytes)} />
          )}
        </>
      )}
      {item.error === undefined ? null : <Muted text={item.error} />}
      {exportRecord === undefined ? (
        <View style={styles.files}>
          <Muted text={t('app.activity.detail.files')} />
          {item.files.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
              {item.files.map((file) => (
                <FileTile
                  key={file.id}
                  file={file}
                  label={t('app.activity.openFile', { name: fileKindText(file, t) })}
                  onPress={() => setViewing({ kind: 'file', file })}
                />
              ))}
            </ScrollView>
          ) : item.filesUnknown ? null : (
            <Muted text={t('app.activity.detail.noFiles')} />
          )}
          {item.filesUnknown ? <Muted text={t('app.activity.detail.filesUnknown')} /> : null}
          {item.missingFileIds.length > 0 ? (
            <Muted text={t('app.activity.detail.filesMissing', { count: item.missingFileIds.length })} />
          ) : null}
        </View>
      ) : exportRecord.state === 'ready' ? (
        <ActionButton
          label={t('app.activity.openFile', { name: t('app.activity.kind.export') })}
          icon="play"
          tone="primary"
          onPress={() => void openExport()}
        />
      ) : (
        <Muted text={t('app.activity.detail.exportNoFile')} />
      )}
    </SheetFrame>
  )
}

type Tr = (key: string, vars?: Readonly<Record<string, string | number>>) => string

export function fileKindText(file: ActivityFile, t: Tr): string {
  return t(`app.activity.fileKind.${file.kind}`)
}

function kindText(item: ActivityItem, t: Tr): string {
  if (item.type === 'delivery') return t(`app.history.recordKind.${item.kind}`)
  return t(`app.activity.kind.${item.type}`)
}

function statusText(item: ActivityItem, t: Tr): string {
  if (item.export !== undefined) return t(`app.activity.exportState.${item.export.state}`)
  if (item.type === 'file') return t('app.activity.fileStatus.sent')
  return t(`app.activity.status.${item.status}`)
}

function bytesText(bytes: number): string {
  const mb = bytes / 1_048_576
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function Fact({ label, value }: { readonly label: string; readonly value: string }): React.JSX.Element {
  return (
    <CardRow first={false}>
      <View style={styles.fact}>
        <Muted text={label} />
        <Primary text={value} />
      </View>
    </CardRow>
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
  fact: { flex: 1, gap: SPACING.sm },
  files: { gap: SPACING.md },
  strip: { gap: SPACING.md },
  actions: { flexDirection: 'row', gap: SPACING.xl, alignItems: 'center' },
})
