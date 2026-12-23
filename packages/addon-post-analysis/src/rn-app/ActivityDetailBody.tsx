/**
 * ActivityDetailBody — every detail of one Activity entry, the same in the sheet (a phone) and the pane (a
 * wide screen), in the order the operator signed off (planning#1289): the files as the kit's gallery, the
 * message, then the facts of the record. What sends the entry out is the header menu (`ActivityEntryMenu`).
 * Deleting a file is the gallery's action (`ActivityGallery`); an export keeps its own open button.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useKitTheme } from '@dominevo/viewer-kit'
import { ActionButton, Muted } from './NcUi.js'
import { ActivityEntryMenu, type EntryView } from './ActivityEntryMenu.js'
import { ActivityGallery, GALLERY_MAX_WIDTH } from './ActivityGallery.js'
import { formatBytes } from './gallery-model.js'
import type { ActivityFile, ActivityItem } from './activity-model.js'
import { formatBody, payloadOf, subtitleOf } from './activity-detail-model.js'
import { KitRichText } from './kit-extras.js'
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

export function ActivityDetailBody({
  item,
  names,
  actions,
  view,
  isAdmin,
  head = true,
}: {
  readonly item: ActivityItem
  readonly names: ActivityEntryNames
  readonly actions: EntryActions
  readonly view: EntryView
  readonly isAdmin: boolean
  /** Draw the title and the date: off inside the sheet, whose own header already says them. */
  readonly head?: boolean
}): React.JSX.Element {
  const t = useNcT()
  const language = useNcLanguage()
  const { colors } = useKitTheme()
  const when = (ms: number): string => new Date(ms).toLocaleString(language)
  const entry = item.entry
  const exportRecord = item.export
  const payload = payloadOf(item)
  const subtitle = subtitleOf(item, names.title)
  const unverified = item.missingFiles.some((m) => m.reason === 'unverified')

  return (
    <View style={styles.root}>
      {head ? (
        <View style={styles.headRow}>
          <View style={styles.head}>
            <Text style={[styles.title, { color: colors.foreground }]}>{names.title}</Text>
            {subtitle === undefined ? null : <Muted text={subtitle} />}
            <Muted text={when(item.atMs)} />
          </View>
          <ActivityEntryMenu item={item} names={names} view={view} />
        </View>
      ) : subtitle === undefined ? null : (
        <Muted text={subtitle} />
      )}
      {exportRecord === undefined ? (
        <ActivityGallery item={item} source={names.camera} isAdmin={isAdmin} actions={actions} />
      ) : null}
      {unverified ? (
        <View style={styles.recheck}>
          <Muted text={t('app.activity.gallery.unverifiedHint')} />
          <ActionButton
            label={t('app.activity.gallery.recheck')}
            icon="refresh"
            onPress={actions.recheck}
          />
        </View>
      ) : null}
      {payload !== undefined && view.payloadShown ? (
        <View
          style={[styles.payload, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <Text selectable style={[styles.source, { color: colors.foreground }]}>
            {JSON.stringify(payload, null, 2)}
          </Text>
        </View>
      ) : null}
      {item.body === undefined ? null : (
        <View style={styles.bodyBox}>
          {!view.raw && KitRichText !== undefined ? (
            <KitRichText text={item.body} size={TYPOGRAPHY.size.md} selectable />
          ) : (
            <Text
              selectable
              style={[view.raw ? styles.source : styles.body, { color: colors.foreground }]}
            >
              {view.raw ? item.body : formatBody(item.body)}
            </Text>
          )}
        </View>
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
            <Fact
              label={t('app.activity.detail.size')}
              value={formatBytes(exportRecord.fileBytes)}
            />
          )}
        </>
      )}
      {exportRecord === undefined ? null : exportRecord.state === 'ready' ? (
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
  headRow: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.md },
  head: { flex: 1, gap: SPACING.sm, paddingBottom: SPACING.md },
  title: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  bodyBox: { gap: SPACING.md, paddingVertical: SPACING.sm },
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
  recheck: { gap: SPACING.sm, maxWidth: GALLERY_MAX_WIDTH },
  payload: { borderWidth: 1, borderRadius: RADIUS.md, padding: SPACING.md },
})
