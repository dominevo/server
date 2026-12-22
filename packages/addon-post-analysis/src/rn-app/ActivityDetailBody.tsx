/**
 * ActivityDetailBody — every detail of one Activity entry, the same in the sheet (a phone) and the pane (a
 * wide screen): title, subtitle and body (formatted or as the source), the facts of the record, the files
 * gallery (a selected preview and a strip to switch), and the actions that send it out (copy, share, export
 * the source as JSON, show the payload). Opening, downloading and deleting a file are `use-entry-actions`.
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useKitTheme, useNotice } from '@dominevo/viewer-kit'
import { ActionButton, CardRow, Muted } from './NcUi.js'
import { FileTile } from './ActivityThumb.js'
import type { ActivityFile, ActivityItem } from './activity-model.js'
import {
  contentText,
  entryExportJson,
  exportFileName,
  formatBody,
  hasMarkup,
  subtitleOf,
  payloadOf,
  pickPreview,
} from './activity-detail-model.js'
import { KitRichText, useClipboard, useShareFile } from './kit-extras.js'
import { shareText, type SendOutcome } from './share-content.js'
import type { EntryActions } from './use-entry-actions.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

export interface ActivityEntryNames {
  /** The camera, or the bucket a post belongs to. */
  readonly camera: string
  readonly cameraLabelKey: 'app.activity.detail.camera' | 'app.activity.detail.group'
  readonly target: string | undefined
  readonly title: string
}

type Tr = (key: string, vars?: Readonly<Record<string, string | number>>) => string

export function fileKindText(file: ActivityFile, t: Tr): string {
  return t(`app.activity.fileKind.${file.kind}`)
}

function kindText(item: ActivityItem, t: Tr): string {
  if (item.type === 'delivery') return t(`app.history.recordKind.${item.kind}`)
  return t(`app.activity.kind.${item.type}`)
}

export function statusText(item: ActivityItem, t: Tr): string {
  if (item.export !== undefined) return t(`app.activity.exportState.${item.export.state}`)
  if (item.type === 'file') return t('app.activity.fileStatus.sent')
  if (item.replacedByRule !== undefined)
    return t('app.history.replacedBy', { rule: item.replacedByRule })
  return t(`app.activity.status.${item.status}`)
}

function bytesText(bytes: number): string {
  const mb = bytes / 1_048_576
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function ActivityDetailBody({
  item,
  names,
  actions,
  head = true,
}: {
  readonly item: ActivityItem
  readonly names: ActivityEntryNames
  readonly actions: EntryActions
  /** Draw the title and the date: off inside the sheet, whose own header already says them. */
  readonly head?: boolean
}): React.JSX.Element {
  const t = useNcT()
  const language = useNcLanguage()
  const { colors } = useKitTheme()
  const notice = useNotice()
  const clipboard = useClipboard()
  const fileShare = useShareFile()
  const [raw, setRaw] = useState(false)
  const [payloadShown, setPayloadShown] = useState(false)
  const [selected, setSelected] = useState<string | undefined>(undefined)
  const when = (ms: number): string => new Date(ms).toLocaleString(language)
  const entry = item.entry
  const exportRecord = item.export
  const markup = item.body !== undefined && hasMarkup(item.body)
  const payload = payloadOf(item)
  const preview = pickPreview(item.files, selected)
  const subtitle = subtitleOf(item, names.title)

  const tell = (outcome: SendOutcome): void => {
    notice({ title: t(`app.activity.send.${outcome}`) })
  }
  const copy = async (text: string): Promise<void> => {
    tell((await clipboard.copy(text)) ? 'copied' : await shareText(text, names.title))
  }

  return (
    <View style={styles.root}>
      {head ? (
        <View style={styles.head}>
          <Text style={[styles.title, { color: colors.foreground }]}>{names.title}</Text>
          {subtitle === undefined ? null : <Muted text={subtitle} />}
          <Muted text={when(item.atMs)} />
        </View>
      ) : subtitle === undefined ? null : (
        <Muted text={subtitle} />
      )}
      <View style={styles.sendRow}>
        {markup ? (
          <ActionButton
            label={raw ? t('app.activity.body.formatted') : t('app.activity.body.source')}
            icon={raw ? 'type' : 'code'}
            onPress={() => setRaw((v) => !v)}
          />
        ) : null}
        <ActionButton
          label={t('app.activity.send.copyContent')}
          icon="copy"
          onPress={() => void copy(contentText(names.title, item.body))}
        />
        <ActionButton
          label={t('app.activity.send.shareContent')}
          icon="share"
          onPress={() =>
            void shareText(contentText(names.title, item.body), names.title).then(tell)
          }
        />
        <ActionButton
          label={t('app.activity.send.exportJson')}
          icon="file-text"
          onPress={() =>
            void fileShare
              .share({
                name: exportFileName(item),
                mimeType: 'application/json',
                text: entryExportJson(item, names),
              })
              .then((o) => tell(o === 'downloaded' ? 'saved' : o))
          }
        />
        <ActionButton
          label={t('app.activity.send.copyJson')}
          icon="braces"
          onPress={() => void copy(entryExportJson(item, names))}
        />
        {payload === undefined ? null : (
          <ActionButton
            label={payloadShown ? t('app.activity.payload.hide') : t('app.activity.payload.show')}
            icon="package"
            onPress={() => setPayloadShown((v) => !v)}
          />
        )}
      </View>
      {payload !== undefined && payloadShown ? (
        <View
          style={[styles.payload, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <Text selectable style={[styles.source, { color: colors.foreground }]}>
            {JSON.stringify(payload, null, 2)}
          </Text>
        </View>
      ) : null}
      {item.body === undefined ? null : (
        <CardRow first>
          <View style={styles.bodyBox}>
            {!raw && KitRichText !== undefined ? (
              <KitRichText text={item.body} size={TYPOGRAPHY.size.md} selectable />
            ) : (
              <Text
                selectable
                style={[raw ? styles.source : styles.body, { color: colors.foreground }]}
              >
                {raw ? item.body : formatBody(item.body)}
              </Text>
            )}
          </View>
        </CardRow>
      )}
      <Fact label={t('app.activity.detail.kind')} value={kindText(item, t)} />
      <Fact
        label={t(item.type === 'export' ? 'app.activity.detail.camera' : names.cameraLabelKey)}
        value={names.camera}
      />
      {item.ruleName === undefined ? null : (
        <Fact label={t('app.activity.detail.rule')} value={item.ruleName} />
      )}
      {names.target === undefined ? null : (
        <Fact label={t('app.activity.detail.sentTo')} value={names.target} />
      )}
      <Fact label={t('app.activity.detail.status')} value={statusText(item, t)} />
      {item.error === undefined ? null : (
        <Fact label={t('app.activity.detail.error')} value={item.error} />
      )}
      <Fact label={t('app.activity.detail.sent')} value={when(item.atMs)} />
      {item.endMs === undefined ? null : (
        <Fact label={t('app.activity.detail.until')} value={when(item.endMs)} />
      )}
      {entry === undefined ? null : (
        <>
          {entry.updatedAt === entry.createdAt ? null : (
            <Fact label={t('app.activity.detail.updated')} value={when(entry.updatedAt)} />
          )}
          <Fact label={t('app.activity.detail.attempts')} value={String(entry.attempts)} />
          {entry.groupPost === undefined || entry.groupPost.members.length === 0 ? null : (
            <Fact
              label={t('app.activity.detail.members')}
              value={entry.groupPost.members
                .map((m) => `${m.targetId}: ${[m.status, m.reason].filter(Boolean).join(': ')}`)
                .join('\n')}
            />
          )}
        </>
      )}
      {exportRecord === undefined ? null : (
        <>
          <Fact label={t('app.activity.detail.profile')} value={exportRecord.profile} />
          {exportRecord.fileBytes === null ? null : (
            <Fact label={t('app.activity.detail.size')} value={bytesText(exportRecord.fileBytes)} />
          )}
        </>
      )}
      {exportRecord === undefined ? (
        <View style={styles.files}>
          <Muted text={t('app.activity.detail.files')} />
          {preview === undefined ? null : (
            <FileTile
              large
              file={preview}
              label={t('app.activity.openFile', { name: fileKindText(preview, t) })}
              onPress={() => actions.setViewing({ kind: 'file', file: preview })}
            />
          )}
          {item.files.length > 1 ? (
            // scroll-inset-ok: a horizontal strip, not a screen scroller
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.strip}
            >
              {item.files.map((file) => (
                <View
                  key={file.id}
                  style={[
                    styles.thumb,
                    { borderColor: file.id === preview?.id ? colors.primary : colors.border },
                  ]}
                >
                  <FileTile
                    file={file}
                    label={fileKindText(file, t)}
                    onPress={() => setSelected(file.id)}
                  />
                </View>
              ))}
            </ScrollView>
          ) : null}
          {item.files.length === 0 && !item.filesUnknown ? (
            <Muted text={t('app.activity.detail.noFiles')} />
          ) : null}
          {item.filesUnknown ? <Muted text={t('app.activity.detail.filesUnknown')} /> : null}
          {item.missingFileIds.length > 0 ? (
            <Muted
              text={t('app.activity.detail.filesMissing', { count: item.missingFileIds.length })}
            />
          ) : null}
        </View>
      ) : exportRecord.state === 'ready' ? (
        <ActionButton
          label={t('app.activity.openFile', { name: t('app.activity.kind.export') })}
          icon="play"
          tone="primary"
          onPress={() => void actions.openExport()}
        />
      ) : (
        <Muted text={t('app.activity.detail.exportNoFile')} />
      )}
    </View>
  )
}

function Fact({
  label,
  value,
}: {
  readonly label: string
  readonly value: string
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <View style={[styles.fact, { borderColor: colors.borderSubtle }]}>
      <Text style={[styles.factLabel, { color: colors.foregroundSubtle }]} numberOfLines={1}>
        {label}
      </Text>
      <Text selectable style={[styles.factValue, { color: colors.foreground }]}>
        {value}
      </Text>
    </View>
  )
}

/** The label column of a fact: wide enough for the longest label on one line. */
const FACT_LABEL_WIDTH = 120

const styles = StyleSheet.create({
  root: { gap: SPACING.md },
  head: { gap: SPACING.sm, paddingBottom: SPACING.md },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  bodyBox: { flex: 1, gap: SPACING.md },
  body: { fontSize: TYPOGRAPHY.size.md, lineHeight: 20 },
  source: { fontSize: TYPOGRAPHY.size.sm, lineHeight: 18 },
  fact: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  factLabel: { width: FACT_LABEL_WIDTH, fontSize: TYPOGRAPHY.size.sm },
  factValue: { flex: 1, fontSize: TYPOGRAPHY.size.md },
  files: { gap: SPACING.md },
  strip: { gap: SPACING.md },
  thumb: { borderWidth: 2, borderRadius: RADIUS.md, overflow: 'hidden' },
  sendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  payload: { borderWidth: 1, borderRadius: RADIUS.md, padding: SPACING.md },
})
