/**
 * MediaOnlineSubtitleSheet — "Search online" of the subtitle sheet: what the provider offers for this
 * item in the preferred language (release, language, downloads) and the day's allowance left. A pick
 * downloads the file as a sidecar and hands the new track back to be selected. An unanswered search is
 * a skeleton, a refusal names its cause and the action that fixes it, and only an answered search with
 * nothing in it says "none found".
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  MenuRow,
  PickerSheet,
  useKitIsAdmin,
  useKitLanguage,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { MediaSkeleton } from './components/MediaSkeleton.js'
import { SheetCloseButton } from './components/SheetCloseButton.js'
import {
  describeSubtitleError,
  formatResetTime,
  resultMeta,
  subtitleErrorCode,
  type OnlineQuota,
  type OnlineSubtitle,
} from './media-online-subtitles.js'
import type { ExternalSubtitle } from './media-subtitles.js'
import { languageName } from './media-tracks.js'
import { SPACING, TABULAR, TYPOGRAPHY } from './media-tokens.js'
import { useFetchOnlineSubtitle, useOnlineQuota, useOnlineSubtitles } from './use-media.js'
import { useMediaT } from './use-media-t.js'

export interface MediaOnlineSubtitleSheetProps {
  readonly itemId: string
  /** Two-letter code the search asks for. */
  readonly language: string
  /** A download finished: the track now exists and is to be selected. */
  readonly onPicked: (subtitle: ExternalSubtitle) => void
  /** Open the Media settings (where the online account is set). */
  readonly onOpenSettings: () => void
  readonly onClose: () => void
}

const SKELETON_ROWS = [0, 1, 2, 3] as const

export function MediaOnlineSubtitleSheet({
  itemId,
  language,
  onPicked,
  onOpenSettings,
  onClose,
}: MediaOnlineSubtitleSheetProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const isAdmin = useKitIsAdmin()
  const search = useOnlineSubtitles(itemId, language)
  const quota = useOnlineQuota()
  const download = useFetchOnlineSubtitle(itemId)
  const metaStyle = [styles.meta, { color: colors.foregroundMuted }]
  const metaTabularStyle = [styles.meta, TABULAR, { color: colors.foregroundMuted }]
  const quotaStyle = [styles.quota, { color: colors.foregroundMuted }]
  const skeletonStyle = styles.skeleton
  const [fetchingId, setFetchingId] = useState<string | null>(null)
  const [failure, setFailure] = useState<unknown>(null)

  const pick = (row: OnlineSubtitle): void => {
    if (fetchingId !== null) return
    setFailure(null)
    setFetchingId(row.id)
    download(row.fileId, row.language)
      .then(onPicked)
      .catch((error: unknown) => setFailure(error))
      .finally(() => setFetchingId(null))
  }

  const errorBlock = (error: unknown, retry: () => void): React.JSX.Element => {
    const view = describeSubtitleError(subtitleErrorCode(error), isAdmin)
    const action =
      view.action === 'settings'
        ? {
            label: t('media.player.onlineOpenSettings'),
            onPress: onOpenSettings,
          }
        : view.action === 'retry'
          ? { label: t('media.common.retry'), onPress: retry }
          : undefined
    return (
      <EmptyState
        tone="danger"
        title={t(view.messageKey)}
        {...(action === undefined ? {} : { action })}
      />
    )
  }

  const quotaLine = (q: OnlineQuota): string | null => {
    if (!q.configured) return null
    if (q.remaining === null) return t('media.player.onlineQuotaUnknown')
    if (q.remaining === 0) {
      return q.resetAt === null
        ? t('media.player.onlineQuotaNone')
        : t('media.player.onlineQuotaNoneUntil', {
            time: formatResetTime(q.resetAt, locale),
          })
    }
    return t('media.player.onlineQuota', { remaining: q.remaining })
  }
  const quotaText = quota.data === undefined ? null : quotaLine(quota.data)
  const wanted = languageName(language, locale) ?? language

  let body: React.ReactNode
  if (failure !== null) {
    body = errorBlock(failure, () => setFailure(null))
  } else if (search.isPending) {
    body = (
      <View testID="media-online-pending">
        {SKELETON_ROWS.map((n) => (
          <MediaSkeleton key={n} style={skeletonStyle} />
        ))}
      </View>
    )
  } else if (search.isError) {
    body = errorBlock(search.error, () => void search.refetch())
  } else if (search.data.length === 0) {
    body = <EmptyState title={t('media.player.onlineEmpty', { language: wanted })} />
  } else {
    body = search.data.map((row) => (
      <MenuRow
        key={row.id}
        testID={`media-online-result-${row.fileId}`}
        label={row.release}
        disabled={fetchingId !== null}
        trailing={
          fetchingId === row.id ? (
            <Text style={metaStyle}>{t('media.player.onlineDownloading')}</Text>
          ) : (
            <Text style={metaTabularStyle}>
              {resultMeta(row, locale, t('media.player.onlineHearingImpaired'))}
            </Text>
          )
        }
        onPress={() => pick(row)}
      />
    ))
  }

  return (
    <PickerSheet
      title={t('media.player.onlineTitle')}
      testID="media-online-subtitle-sheet"
      onClose={onClose}
      headerRight={<SheetCloseButton onPress={onClose} />}
    >
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>
        {quotaText === null ? null : (
          <Text testID="media-online-quota" style={quotaStyle}>
            {quotaText}
          </Text>
        )}
        {body}
      </ScrollView>
    </PickerSheet>
  )
}

const styles = StyleSheet.create({
  list: { paddingBottom: SPACING.lg },
  quota: {
    fontSize: TYPOGRAPHY.size.sm,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.md,
  },
  skeleton: {
    height: 44,
    marginHorizontal: SPACING.xl,
    marginVertical: SPACING.sm,
  },
  meta: { fontSize: TYPOGRAPHY.size.sm },
})
