/** MediaFileHistoryScreen — who moved, restored or deleted the files of a title, day by day. */
import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { EmptyState, Section, useKitTheme } from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaFilesPage } from './components/MediaFilesPage.js'
import { MediaSkeleton, skeletonKeys } from './components/MediaSkeleton.js'
import { MediaValueRow } from './components/MediaValueRow.js'
import { readErrorKey, formatBytes, historyDays, historyWho } from './media-files.js'
import { HISTORY_LIMIT, useFileHistory } from './use-media-files.js'
import { useMediaLanguage } from './use-media.js'
import { SPACING, TYPOGRAPHY } from './media-tokens.js'
import { useMediaT } from './use-media-t.js'

const PENDING_ROWS = 3
const PENDING = { height: 56 }

export interface MediaFileHistoryScreenProps {
  readonly itemId: string
}

export function MediaFileHistoryScreen({ itemId }: MediaFileHistoryScreenProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const { colors } = useKitTheme()
  const history = useFileHistory(itemId)
  const rows = history.data
  return (
    <MediaFilesPage title={t('media.files.history')} testID="media-file-history-page">
      {history.isError && rows === undefined ? (
        <MediaErrorState
          title={t('media.files.historyPage.loadFailed')}
          body={t(readErrorKey(history.error))}
          onRetry={() => void history.refetch()}
        />
      ) : rows === undefined ? (
        skeletonKeys(PENDING_ROWS).map((key) => (
          // ui-check-ok: skeleton geometry only (a row height), no colour or spacing
          <MediaSkeleton key={key} testID="media-files-pending" style={PENDING} />
        ))
      ) : rows.length === 0 ? (
        <EmptyState icon="history" title={t('media.files.historyPage.isEmpty')} />
      ) : (
        <>
          {historyDays(rows, Date.now(), locale, t).map((day) => (
            <Section key={day.title} title={day.title}>
              {day.rows.map((row, index) => (
                <MediaValueRow
                  key={row.id}
                  testID={`media-history-${row.id}`}
                  label={t(`media.files.historyPage.${row.operation}`, { count: row.files })}
                  line={historyWho(row, locale, t)}
                  value={formatBytes(row.bytes, locale)}
                  wrap
                  last={index === day.rows.length - 1}
                />
              ))}
            </Section>
          ))}
          {rows.length < HISTORY_LIMIT ? null : (
            <Text
              testID="media-history-older"
              style={[styles.note, { color: colors.foregroundMuted }]}
            >
              {t('media.files.historyPage.older', { count: rows.length })}
            </Text>
          )}
        </>
      )}
    </MediaFilesPage>
  )
}

const styles = StyleSheet.create({
  note: { fontSize: TYPOGRAPHY.size.sm, paddingHorizontal: SPACING.md },
})
