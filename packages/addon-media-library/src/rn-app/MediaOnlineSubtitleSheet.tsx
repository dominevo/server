/**
 * MediaOnlineSubtitleSheet — "Search online" of the subtitle sheet: what the provider offers for this
 * item in one language (the person's, changeable for this sheet only), the day's allowance left and
 * the provider's credit. A pick downloads the file as a sidecar and hands the new track back to be selected. An unanswered search is
 * a skeleton, a refusal names its cause and the action that fixes it, and only an answered search with
 * nothing in it says "none found".
 */
import React, { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  EmptyState,
  MenuRow,
  PickerSheet,
  SelectRow,
  useKitIsAdmin,
  useKitLanguage,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { MediaSkeleton } from './components/MediaSkeleton.js'
import { SheetCloseButton } from './components/SheetCloseButton.js'
import { MediaOnlineAllowance } from './components/MediaOnlineAllowance.js'
import { MediaOnlineCredit } from './components/MediaOnlineCredit.js'
import {
  describeSubtitleError,
  resultMeta,
  subtitleErrorCode,
  type OnlineSubtitle,
} from './media-online-subtitles.js'
import type { ExternalSubtitle } from './media-subtitles.js'
import { languageName, PREFERRED_LANGUAGES } from './media-tracks.js'
import { SPACING, TABULAR, TYPOGRAPHY } from './media-tokens.js'
import { useFetchOnlineSubtitle, useOnlineQuota, useOnlineSubtitles } from './use-media.js'
import { useMediaT } from './use-media-t.js'

export interface MediaOnlineSubtitleSheetProps {
  readonly itemId: string
  /** The person's two-letter code: the search starts with it. */
  readonly language: string
  /** A download finished: the track exists and is to be selected; `stay` keeps the sheet open on a notice. */
  readonly onPicked: (subtitle: ExternalSubtitle, stay: boolean) => void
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
  // For this sheet only: the stored preference is not touched.
  const [chosen, setChosen] = useState(language)
  const search = useOnlineSubtitles(itemId, chosen)
  const quota = useOnlineQuota()
  const download = useFetchOnlineSubtitle(itemId)
  const metaStyle = [styles.meta, { color: colors.foregroundMuted }]
  const metaTabularStyle = [styles.meta, TABULAR, { color: colors.foregroundMuted }]
  const skeletonStyle = styles.skeleton
  const [fetchingId, setFetchingId] = useState<string | null>(null)
  const [failure, setFailure] = useState<unknown>(null)

  const pick = (row: OnlineSubtitle): void => {
    if (fetchingId !== null) return
    setFailure(null)
    setFetchingId(row.id)
    const refusedBefore = quota.data?.account === 'refused'
    download(row.fileId, row.language)
      .then(async (subtitle) => {
        // The download may be what found the account refused: the person has to see it said.
        const after = await quota.refetch()
        onPicked(subtitle, !refusedBefore && after.data?.account === 'refused')
      })
      .catch((error: unknown) => {
        setFailure(error)
        void quota.refetch()
      })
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

  const nameOf = (code: string): string => languageName(code, locale) ?? code
  const wanted = nameOf(chosen)
  const languageOptions = [
    { value: language, label: nameOf(language), detail: t('media.player.onlineYourLanguage') },
    ...PREFERRED_LANGUAGES.filter((code) => code !== language).map((code) => ({
      value: code,
      label: nameOf(code),
    })),
  ]
  const choose = (code: string): void => {
    setFailure(null)
    setChosen(code)
  }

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
      <SelectRow
        label={t('media.player.onlineLanguage')}
        options={languageOptions}
        value={chosen}
        onChange={choose}
      />
      {quota.data === undefined ? null : (
        <MediaOnlineAllowance quota={quota.data} onOpenSettings={onOpenSettings} />
      )}
      {/* scroll-inset-ok: the body of a sheet, bounded by the sheet */}
      <ScrollView contentContainerStyle={styles.list}>{body}</ScrollView>
      <MediaOnlineCredit />
    </PickerSheet>
  )
}

const styles = StyleSheet.create({
  list: { paddingBottom: SPACING.lg },
  skeleton: {
    height: 44,
    marginHorizontal: SPACING.xl,
    marginVertical: SPACING.sm,
  },
  meta: { fontSize: TYPOGRAPHY.size.sm },
})
