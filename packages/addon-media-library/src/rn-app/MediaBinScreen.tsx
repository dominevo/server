/**
 * MediaBinScreen — the bin (administrators): how long it keeps, what it holds, the restore of one
 * entry and the deletion of everything for good.
 */
import React, { useMemo } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  haptics,
  Section,
  SelectRow,
  useConfirm,
  useKitTheme,
  useNotice,
} from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaFilesPage } from './components/MediaFilesPage.js'
import { MediaSkeleton, skeletonKeys } from './components/MediaSkeleton.js'
import { MediaValueRow } from './components/MediaValueRow.js'
import {
  daysLeftText,
  errorKey,
  readErrorKey,
  formatBytes,
  keepChoices,
  stayedLines,
  type BinEntry,
} from './media-files.js'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useBinList, useEmptyBin, useRestoreEntry, useSetKeepDays } from './use-media-files.js'
import { useMediaLanguage } from './use-media.js'
import { useMediaT } from './use-media-t.js'

const PENDING_ROWS = 3
const PENDING = { height: 56 }

export function MediaBinScreen(): React.JSX.Element {
  const t = useMediaT()
  const bin = useBinList()
  const data = bin.data
  return (
    <MediaFilesPage title={t('media.files.bin.title')} testID="media-bin-page">
      {bin.isError && data === undefined ? (
        <MediaErrorState
          title={t('media.files.bin.loadFailed')}
          body={t(readErrorKey(bin.error))}
          onRetry={() => void bin.refetch()}
        />
      ) : data === undefined ? (
        skeletonKeys(PENDING_ROWS).map((key) => (
          <MediaSkeleton key={key} testID="media-files-pending" style={PENDING} />
        ))
      ) : (
        <Held keepDays={data.keepDays} totalBytes={data.totalBytes} entries={data.entries} />
      )}
    </MediaFilesPage>
  )
}

interface HeldProps {
  readonly keepDays: number
  readonly totalBytes: number
  readonly entries: readonly BinEntry[]
}

function Held({ keepDays, totalBytes, entries }: HeldProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const notify = useNotice()
  const restore = useRestoreEntry()
  const empty = useEmptyBin()
  const setKeep = useSetKeepDays()
  const keepOptions = useMemo(
    () =>
      keepChoices(keepDays).map((days) => ({
        value: days,
        label: t('media.files.bin.days', { count: days }),
      })),
    [keepDays, t],
  )
  const failed = (error: unknown): void =>
    notify({
      title: t('media.files.error.title'),
      message: t(errorKey(error)),
      dismissLabel: t('media.common.ok'),
    })

  const restoreOne = (entry: BinEntry): void => {
    haptics.tap()
    restore.mutate(entry.id, {
      onError: failed,
      onSuccess: (done) => {
        const lines = stayedLines(done.results, t)
        notify({
          title:
            lines.length === 0
              ? t('media.files.result.restored', { count: done.restored })
              : t('media.files.result.restoredPartial', {
                  count: done.restored,
                  total: done.results.length,
                }),
          ...(lines.length === 0 ? {} : { message: lines.join('\n') }),
          dismissLabel: t('media.common.ok'),
        })
      },
    })
  }

  const emptyAll = async (): Promise<void> => {
    const files = entries.reduce((sum, entry) => sum + entry.files, 0)
    const ok = await confirm({
      title: t('media.files.bin.emptyTitle'),
      message: t('media.files.bin.emptyMessage', {
        count: files,
        size: formatBytes(totalBytes, locale),
      }),
      confirmLabel: t('media.files.bin.emptyConfirm'),
      destructive: true,
    })
    if (!ok) return
    empty.mutate(undefined, {
      onError: failed,
      onSuccess: (done) =>
        notify({
          title: t('media.files.bin.emptied', {
            count: done.removed,
            size: formatBytes(done.removedBytes, locale),
          }),
          ...(done.failed > 0
            ? { message: t('media.files.bin.failed', { count: done.failed }) }
            : {}),
          dismissLabel: t('media.common.ok'),
        }),
    })
  }

  const muted = { color: colors.foregroundMuted }
  return (
    <>
      <Section>
        <SelectRow
          label={t('media.files.bin.keep')}
          options={keepOptions}
          value={keepDays}
          // save-discard: one value, applied when picked, as the approved drawing has it
          onChange={(days) => {
            if (days !== keepDays) setKeep.mutate(days, { onError: failed })
          }}
          last
        />
      </Section>
      {entries.length === 0 ? (
        <EmptyState icon="trash-2" title={t('media.files.bin.isEmpty')} />
      ) : (
        <>
          <Section title={t('media.files.bin.section', { size: formatBytes(totalBytes, locale) })}>
            {entries.map((entry, index) => (
              <MediaValueRow
                key={entry.id}
                testID={`media-bin-entry-${entry.id}`}
                label={entry.title}
                line={[
                  `${t('media.files.count', { count: entry.files })} · ${daysLeftText(entry.daysLeft, t)}`,
                  ...(entry.folder === 'configured' ? [] : [t('media.files.bin.notConfigured')]),
                ].join('\n')}
                last={index === entries.length - 1}
                right={
                  <View style={styles.end}>
                    <Text style={[styles.size, muted]}>{formatBytes(entry.bytes, locale)}</Text>
                    {restore.isPending && restore.variables === entry.id ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Pressable
                        testID={`media-bin-restore-${entry.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={`${t('media.files.bin.restore')}: ${entry.title}`}
                        disabled={restore.isPending}
                        hitSlop={12}
                        onPress={() => restoreOne(entry)}
                      >
                        <Text style={[styles.restore, { color: colors.primary }]}>
                          {t('media.files.bin.restore')}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                }
              />
            ))}
          </Section>
          <View style={styles.emptying}>
            <Section>
              <MediaValueRow
                testID="media-bin-empty"
                label={t('media.files.bin.empty')}
                line={null}
                right={<Text style={[styles.size, muted]}>{formatBytes(totalBytes, locale)}</Text>}
                danger
                onPress={() => {
                  if (!empty.isPending) void emptyAll()
                }}
                last
              />
            </Section>
            <Text style={[styles.note, muted]}>{t('media.files.bin.emptyNote')}</Text>
          </View>
        </>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  end: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  size: { fontSize: TYPOGRAPHY.size.md },
  restore: { fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  emptying: { gap: SPACING.md },
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
})
