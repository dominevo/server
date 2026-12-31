/** MediaFileHistoryScreen — who moved, restored or deleted the files of a title, day by day. */
import React from 'react'
import { EmptyState, Section } from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaFilesPage } from './components/MediaFilesPage.js'
import { MediaSkeleton, skeletonKeys } from './components/MediaSkeleton.js'
import { MediaValueRow } from './components/MediaValueRow.js'
import { readErrorKey, formatBytes, historyDays, historyWho } from './media-files.js'
import { useFileHistory } from './use-media-files.js'
import { useMediaLanguage } from './use-media.js'
import { useMediaT } from './use-media-t.js'

const PENDING_ROWS = 3
const PENDING = { height: 56 }

export interface MediaFileHistoryScreenProps {
  readonly itemId: string
}

export function MediaFileHistoryScreen({ itemId }: MediaFileHistoryScreenProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const history = useFileHistory()
  const rows = history.data?.filter((row) => row.itemId === itemId)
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
        historyDays(rows, Date.now(), locale, t).map((day) => (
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
        ))
      )}
    </MediaFilesPage>
  )
}
