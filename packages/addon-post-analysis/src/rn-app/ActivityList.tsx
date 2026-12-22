/**
 * ActivityList — the List view of the Activity section: compact, detailed rows over the same joined
 * entries the timeline draws (deliveries, exports, files nobody delivered). A row says what it is (a glyph),
 * the rule, the title, one line of the body, the status and the time; with previews on it also shows a
 * preview of its file, and a row with several files a strip to switch between them. The list asks for the
 * previous day by itself when its end is reached.
 */
import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Icon, useKitTheme, KitScreenScroll } from '@dominevo/viewer-kit'
import { FileTile } from './ActivityThumb.js'
import { activityRow, isNearEnd, pickPreview, type ActivityGlyph } from './activity-detail-model.js'
import type { ActivityItem } from './activity-model.js'
import { KitRichText } from './kit-extras.js'
import { fileKindText } from './ActivityDetailBody.js'
import { RADIUS, SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcLanguage, useNcT } from './use-nc-t.js'

/** How far from the end the next day is asked for, in px. */
const END_THRESHOLD = 240

const GLYPH_NAME: Readonly<Record<ActivityGlyph, string>> = {
  bell: 'bell',
  film: 'film',
  image: 'image',
  video: 'video',
  audio: 'volume-2',
}

export function ActivityList({
  items,
  titleOf,
  selectedId,
  previews,
  onSelect,
  onEnd,
  footer,
}: {
  readonly items: readonly ActivityItem[]
  readonly titleOf: (item: ActivityItem) => string
  readonly selectedId: string | null
  readonly previews: boolean
  readonly onSelect: (item: ActivityItem) => void
  /** The end of the list was reached (fires on every scroll event near it; the caller decides). */
  readonly onEnd: () => void
  readonly footer: React.ReactNode
}): React.JSX.Element {
  const [shown, setShown] = useState<Readonly<Record<string, string>>>({})
  return (
    <KitScreenScroll
      contentContainerStyle={styles.content}
      scrollEventThrottle={64}
      onScroll={(e) => {
        const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
        if (
          isNearEnd({
            offsetY: contentOffset.y,
            viewHeight: layoutMeasurement.height,
            contentHeight: contentSize.height,
            threshold: END_THRESHOLD,
          })
        ) {
          onEnd()
        }
      }}
    >
      {items.map((item) => (
        <Row
          key={item.id}
          item={item}
          title={titleOf(item)}
          selected={item.id === selectedId}
          previews={previews}
          previewId={shown[item.id]}
          onPreview={(fileId) => setShown((prev) => ({ ...prev, [item.id]: fileId }))}
          onSelect={() => onSelect(item)}
        />
      ))}
      {footer}
    </KitScreenScroll>
  )
}

function Row({
  item,
  title,
  selected,
  previews,
  previewId,
  onPreview,
  onSelect,
}: {
  readonly item: ActivityItem
  readonly title: string
  readonly selected: boolean
  readonly previews: boolean
  readonly previewId: string | undefined
  readonly onPreview: (fileId: string) => void
  readonly onSelect: () => void
}): React.JSX.Element {
  const t = useNcT()
  const language = useNcLanguage()
  const { colors } = useKitTheme()
  const row = activityRow(item, title)
  const failed = row.status === 'dead'
  const statusColor = failed ? colors.danger : row.status === 'pending' ? colors.warning : colors.success
  const preview = previews ? pickPreview(row.files, previewId) : undefined
  const statusLabel =
    item.export !== undefined
      ? t(`app.activity.exportState.${item.export.state}`)
      : item.type === 'file'
        ? t('app.activity.fileStatus.sent')
        : item.replacedByRule !== undefined
          ? t('app.history.replacedBy', { rule: item.replacedByRule })
          : t(`app.activity.status.${row.status}`)
  return (
    <View
      style={[
        styles.row,
        { backgroundColor: colors.surface, borderColor: selected ? colors.primary : colors.border },
      ]}
    >
      <Pressable onPress={onSelect} accessibilityRole="button" accessibilityLabel={title} style={styles.main}>
        <View style={[styles.glyph, { backgroundColor: colors.background }]}>
          <Icon name={GLYPH_NAME[row.glyph]} size={18} color={failed ? colors.danger : colors.foregroundMuted} />
        </View>
        <View style={styles.text}>
          <View style={styles.top}>
            <Text numberOfLines={1} style={[styles.rule, { color: colors.foregroundSubtle }]}>
              {row.ruleName ??
                (item.type === 'delivery' ? t(`app.history.recordKind.${item.kind}`) : t(`app.activity.kind.${item.type}`))}
            </Text>
            <Text style={[styles.time, { color: colors.foregroundMuted }]}>
              {new Date(row.atMs).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' })}
            </Text>
          </View>
          <Text numberOfLines={1} style={[styles.title, { color: colors.foreground }]}>
            {title}
          </Text>
          {row.bodyLine === undefined ? null : KitRichText !== undefined && item.body !== undefined ? (
            <KitRichText text={item.body} size={TYPOGRAPHY.size.sm} muted numberOfLines={1} />
          ) : (
            <Text numberOfLines={1} style={[styles.bodyLine, { color: colors.foregroundMuted }]}>
              {row.bodyLine}
            </Text>
          )}
        </View>
        <View style={[styles.badge, { borderColor: statusColor }]}>
          <Text style={[styles.badgeText, { color: statusColor }]}>{statusLabel}</Text>
        </View>
      </Pressable>
      {preview === undefined ? null : (
        <View style={styles.previewBox}>
          <FileTile
            large
            file={preview}
            label={t('app.activity.openFile', { name: fileKindText(preview, t) })}
            onPress={onSelect}
          />
          {row.files.length > 1 ? (
            // scroll-inset-ok: a horizontal strip, not a screen scroller
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
              {row.files.map((file) => (
                <View
                  key={file.id}
                  style={[styles.thumb, { borderColor: file.id === preview.id ? colors.primary : colors.border }]}
                >
                  <FileTile file={file} label={fileKindText(file, t)} onPress={() => onPreview(file.id)} />
                </View>
              ))}
            </ScrollView>
          ) : null}
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  content: { padding: SPACING.md, gap: SPACING.md },
  row: { borderWidth: 1, borderRadius: RADIUS.lg, overflow: 'hidden' },
  main: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, padding: SPACING.md },
  glyph: { width: 32, height: 32, borderRadius: RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: SPACING.xs },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACING.md },
  rule: { flex: 1, fontSize: TYPOGRAPHY.size.xs },
  time: { fontSize: TYPOGRAPHY.size.xs },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.medium },
  bodyLine: { fontSize: TYPOGRAPHY.size.sm },
  badge: { borderWidth: 1, borderRadius: RADIUS.pill, paddingHorizontal: SPACING.md, paddingVertical: SPACING.xs },
  badgeText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: TYPOGRAPHY.weight.medium },
  previewBox: { gap: SPACING.sm, paddingHorizontal: SPACING.md, paddingBottom: SPACING.md },
  strip: { gap: SPACING.sm },
  thumb: { borderWidth: 2, borderRadius: RADIUS.md, overflow: 'hidden' },
})
