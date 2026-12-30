/**
 * The dashboards of the hub on the phone: the pages of the open one on top, the chosen page below, both
 * remembered for the person. It reads only; the dashboards are edited on the web page.
 */

import {
  EmptyState,
  KitScreenScroll,
  useCapClient,
  useKitFrameActive,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { DashboardSummary } from '../dashboards/data/port'
import { dashboardListQuery, dashboardQuery, readAgain } from '../dashboards/data/use-dashboards'
import { chosenPageOf, keptPages, rememberedPages } from './chosen-page'
import { DashboardPageList } from './DashboardPages'
import { DashboardsSheet } from './DashboardsSheet'
import { createDashboardReads } from './hub-reads'
import { useKitHubConnection, useKitPlace } from './kit-parts'
import { NativeDashboardHost, PERSON } from './native-host'
import { PageNames } from './PageNames'
import { Loading, StateView } from './StateViews'
import { readStateOf } from './screen-state'
import { useWords } from './words'

type Reads = ReturnType<typeof createDashboardReads>

/** What changed while the hub was away, or the app was not looked at, told nobody: read it again. */
function useReadAgainOnReturn(): void {
  const live = useKitHubConnection().status === 'connected'
  const seen = useKitFrameActive()
  const queries = useQueryClient()
  const current = live && seen
  const was = useRef(current)
  useEffect(() => {
    if (current && !was.current) readAgain(queries, PERSON)
    was.current = current
  }, [current, queries])
}

interface StaleNoteProps {
  readonly onRetry: () => void
}

function StaleNote({ onRetry }: StaleNoteProps): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        paddingHorizontal: spacing.lg,
      }}
    >
      <Text style={{ color: colors.warning, fontSize: typography.size.sm }}>
        {text('dashboardsApp.stale')}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={{ paddingVertical: spacing.sm }}
      >
        <Text style={{ color: colors.primary, fontSize: typography.size.sm }}>
          {text('dashboardsApp.retry')}
        </Text>
      </Pressable>
    </View>
  )
}

/** The read of the open dashboard: the screen needs it too, to say that what it shows is old. */
function useOpenDashboard(id: string | undefined, reads: Reads) {
  const link = useKitHubConnection().status
  return useQuery({
    ...dashboardQuery(PERSON, id ?? '', reads),
    enabled: id !== undefined && link === 'connected',
  })
}

interface OpenDashboardProps {
  readonly summary: DashboardSummary
  readonly read: ReturnType<typeof useOpenDashboard>
  readonly page: string | undefined
  readonly onPage: (pageId: string) => void
  readonly onOpenDashboards: () => void
}

function OpenDashboard({
  summary,
  read,
  page,
  onPage,
  onOpenDashboards,
}: OpenDashboardProps): ReactElement {
  const { spacing, colors, typography } = useKitTheme()
  const text = useWords()
  const queries = useQueryClient()
  const link = useKitHubConnection().status
  const { id } = summary
  const answer = read.data
  const gone = answer?.status === 'not-found'
  // Deleted since the list was read: the list is asked again, and the choice falls back.
  useEffect(() => {
    if (gone) readAgain(queries, PERSON, id)
  }, [gone, queries, id])
  const state = readStateOf(read, link)
  const content = state === 'ready' && answer?.status === 'ok' ? answer.dashboard.content : null
  // The pages of the dashboard as read, and until then as the list knew them.
  const pages = content?.pages ?? summary.pages
  const chosen = chosenPageOf(pages, page)
  // A dashboard of one page goes by its own name.
  const names = pages.length > 1 ? pages : pages.map((one) => ({ ...one, title: summary.title }))
  const shown = content?.pages.find((one) => one.id === chosen?.id)
  return (
    <>
      <PageNames
        pages={names}
        chosenId={chosen?.id ?? ''}
        onChoose={onPage}
        onOpenDashboards={onOpenDashboards}
        opensLabel={text('dashboardsApp.openDashboards')}
      />
      <KitScreenScroll contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}>
          {text('dashboardsApp.notDrawn')}
        </Text>
        {state !== 'ready' || !answer ? (
          <StateView state={state} onRetry={() => void read.refetch()} />
        ) : shown ? (
          <DashboardPageList key={shown.id} page={shown} />
        ) : (
          <EmptyState title={text('dashboardsApp.gone')} />
        )}
      </KitScreenScroll>
    </>
  )
}

function Dashboards(): ReactElement {
  const { colors } = useKitTheme()
  const text = useWords()
  const client = useCapClient()
  const reads = useMemo(() => createDashboardReads(client), [client])
  const link = useKitHubConnection().status
  // Nothing is asked of a hub that is not there: it is asked when it is.
  const list = useQuery({ ...dashboardListQuery(PERSON, reads), enabled: link === 'connected' })
  const place = useKitPlace('dashboard')
  const pagePlace = useKitPlace('page')
  const [choosing, setChoosing] = useState(false)
  useReadAgainOnReturn()
  const listed = list.data
  const chosen = listed?.find(({ id }) => id === place.value) ?? listed?.[0]
  const open = useOpenDashboard(place.ready ? chosen?.id : undefined, reads)

  const retry = (): void => {
    void list.refetch()
    if (chosen) void open.refetch()
  }
  const state = readStateOf(list, link)
  const dashboards = list.data
  if (state !== 'ready' || !dashboards) return <StateView state={state} onRetry={retry} />
  if (!place.ready || !pagePlace.ready) return <Loading />
  const pages = rememberedPages(pagePlace.value)
  const stale = link === 'offline' || list.isError || (open.isError && open.data !== undefined)
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {stale ? <StaleNote onRetry={retry} /> : null}
      {chosen ? (
        <>
          <OpenDashboard
            key={chosen.id}
            summary={chosen}
            read={open}
            page={pages[chosen.id]}
            onPage={(pageId) =>
              pagePlace.set(keptPages({ ...pages, [chosen.id]: pageId }, dashboards))
            }
            onOpenDashboards={() => setChoosing(true)}
          />
          <DashboardsSheet
            visible={choosing}
            dashboards={dashboards}
            chosenId={chosen.id}
            onChoose={(id) => {
              place.set(id)
              setChoosing(false)
            }}
            onClose={() => setChoosing(false)}
          />
        </>
      ) : (
        <EmptyState
          title={text('dashboardsApp.none.title')}
          body={text('dashboardsApp.none.body')}
        />
      )}
    </View>
  )
}

/** The root the viewer mounts. */
export function DashboardsApp(): ReactElement {
  return (
    <NativeDashboardHost>
      <Dashboards />
    </NativeDashboardHost>
  )
}
