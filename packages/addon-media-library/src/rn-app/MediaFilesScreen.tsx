/**
 * MediaFilesScreen — a title's files and folder (administrators): where they are and how much is
 * free there, the seasons (a film shows its files), the other files, the history and the move of
 * everything to the bin.
 */
import React, { useMemo } from 'react'
import type { MediaTitleFiles } from '@dominevo/types'
import { EmptyState, Section } from '@dominevo/viewer-kit'
import { MediaErrorState } from './MediaErrorState.js'
import { MediaFilesPage } from './components/MediaFilesPage.js'
import { MediaSkeleton, skeletonKeys } from './components/MediaSkeleton.js'
import { MediaValueRow } from './components/MediaValueRow.js'
import {
  duplicatedEpisodes,
  errorKey,
  readErrorKey,
  formatBytes,
  type EpisodeTitles,
} from './media-files.js'
import { fileHistoryPath, folderPath, seasonFilesPath } from './media-routes.js'
import { seasonLabelKey } from './media-series.js'
import { useFileChoice } from './use-file-choice.js'
import { HISTORY_LIMIT, useFileHistory, useTitleFiles } from './use-media-files.js'
import { useMoveStatus } from './use-media-folder.js'
import { useMediaLanguage } from './use-media.js'
import { useMediaNav } from './use-media-nav.js'
import { useMediaT } from './use-media-t.js'

const NO_TITLES: EpisodeTitles = new Map()
const PENDING_ROWS = 3

export interface MediaFilesScreenProps {
  readonly itemId: string
}

export function MediaFilesScreen({ itemId }: MediaFilesScreenProps): React.JSX.Element {
  const t = useMediaT()
  const read = useTitleFiles(itemId)
  const data = read.data
  const all = useMemo(() => data?.seasons.flatMap((season) => [...season.files]) ?? [], [data])
  // a film's files are chosen here; a series' files on their season's page
  const choice = useFileChoice({
    itemId,
    files: data?.kind === 'movie' ? all : [],
    all,
    titles: NO_TITLES,
  })
  const gone = read.isError && errorKey(read.error) === 'media.files.error.unknown-item'
  return (
    <MediaFilesPage title={t('media.files.title')} testID="media-files-page" docked={choice.bar}>
      {gone ? (
        <EmptyState icon="folder" title={t('media.files.gone')} />
      ) : read.isError && data === undefined ? (
        <MediaErrorState
          title={t('media.files.loadFailed')}
          body={t(readErrorKey(read.error))}
          onRetry={() => void read.refetch()}
        />
      ) : data === undefined ? (
        skeletonKeys(PENDING_ROWS).map((key) => (
          // ui-check-ok: skeleton geometry only (a row height), no colour or spacing
          <MediaSkeleton key={key} testID="media-files-pending" style={PENDING} />
        ))
      ) : (
        <Loaded itemId={itemId} data={data} rows={choice.rows} onBinAll={choice.binAll} />
      )}
      {choice.sheets}
    </MediaFilesPage>
  )
}

const PENDING = { height: 56 }

interface LoadedProps {
  readonly itemId: string
  readonly data: MediaTitleFiles
  readonly rows: React.JSX.Element
  readonly onBinAll: () => void
}

function Loaded({ itemId, data, rows, onBinAll }: LoadedProps): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const nav = useMediaNav()
  const extras = data.extras.count
  if (data.fileCount === 0) {
    // files that were moved by hand are found again from the folder page
    return (
      <>
        <MovingRow itemId={itemId} />
        <EmptyState icon="folder" title={t('media.files.noFiles')} />
        <Section>
          <MediaValueRow
            testID="media-files-folder"
            icon="folder"
            label={t('media.files.folder')}
            line={null}
            onPress={() => nav.open(folderPath(itemId))}
          />
          <HistoryRow itemId={itemId} />
        </Section>
      </>
    )
  }
  return (
    <>
      <MovingRow itemId={itemId} />
      <Section title={t('media.files.folder')}>
        {data.folders.map((folder, index) => (
          <MediaValueRow
            key={folder.path}
            testID="media-files-folder"
            icon="folder"
            wrap
            label={folder.path}
            line={
              folder.freeBytes === null
                ? t('media.files.freeUnknown')
                : t('media.files.free', { size: formatBytes(folder.freeBytes, locale) })
            }
            onPress={() => nav.open(folderPath(itemId))}
            last={index === data.folders.length - 1}
          />
        ))}
      </Section>
      <Section title={t('media.files.section', { size: formatBytes(data.totalBytes, locale) })}>
        {data.kind === 'movie'
          ? rows
          : data.seasons.map((season, index) => {
              const doubled = duplicatedEpisodes(season.files)
              return (
                <MediaValueRow
                  key={season.seasonNumber ?? 'none'}
                  testID={`media-files-season-${season.seasonNumber ?? 'none'}`}
                  label={
                    season.seasonNumber === null
                      ? t('media.files.noSeason')
                      : t(seasonLabelKey(season.seasonNumber), { number: season.seasonNumber })
                  }
                  line={[
                    t('media.files.count', { count: season.files.length }),
                    ...(doubled > 0 ? [t('media.files.duplicated', { count: doubled })] : []),
                  ].join(', ')}
                  value={formatBytes(season.bytes, locale)}
                  onPress={() => nav.open(seasonFilesPath(itemId, season.seasonNumber))}
                  last={index === data.seasons.length - 1 && extras === 0}
                />
              )
            })}
        {extras > 0 ? (
          <MediaValueRow
            testID="media-files-extras"
            label={t('media.files.extras')}
            line={t('media.files.extrasLine')}
            value={formatBytes(data.extras.bytes, locale)}
            last
          />
        ) : null}
      </Section>
      <Section>
        <HistoryRow itemId={itemId} />
      </Section>
      <Section>
        <MediaValueRow
          testID="media-files-bin-all"
          label={t('media.files.allToBin')}
          line={null}
          danger
          onPress={onBinAll}
          last
        />
      </Section>
    </>
  )
}

/** A move of this title that runs, said at the head of its files. */
function MovingRow({ itemId }: { readonly itemId: string }): React.JSX.Element | null {
  const t = useMediaT()
  const nav = useMediaNav()
  const status = useMoveStatus().data
  if (status?.itemId !== itemId || status.state !== 'running') return null
  return (
    <Section>
      <MediaValueRow
        testID="media-files-moving"
        icon="folder"
        label={t('media.files.running.title')}
        line={t('media.files.running.files', {
          done: status.filesDone,
          total: status.filesTotal,
        })}
        onPress={() => nav.open(folderPath(itemId))}
        last
      />
    </Section>
  )
}

function HistoryRow({ itemId }: { readonly itemId: string }): React.JSX.Element {
  const t = useMediaT()
  const nav = useMediaNav()
  const history = useFileHistory(itemId)
  const count = history.data?.length
  const full = history.data?.length === HISTORY_LIMIT
  const value =
    count === undefined
      ? history.isError
        ? t('media.files.notRead')
        : ''
      : full
        ? t('media.files.operationsMore', { count })
        : count === 0
          ? t('media.files.operationsNone')
          : t('media.files.operations', { count })
  return (
    <MediaValueRow
      testID="media-files-history"
      label={t('media.files.history')}
      line={null}
      value={value}
      onPress={() => nav.open(fileHistoryPath(itemId))}
      last
    />
  )
}
