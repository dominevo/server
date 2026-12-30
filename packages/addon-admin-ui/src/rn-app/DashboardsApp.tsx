/**
 * The dashboards of the hub on the phone: their names on top, the chosen one below, remembered for the
 * person. It reads only; the dashboards are edited on the web page.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  EmptyState,
  KitScreenScroll,
  useCapClient,
  useKitFrameActive,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { type ReactElement, useEffect, useMemo, useRef } from 'react'
import { Pressable, Text, View } from 'react-native'
import { dashboardListQuery, dashboardQuery, readAgain } from '../dashboards/data/use-dashboards'
import { DashboardNames } from './DashboardNames'
import { DashboardPageList } from './DashboardPages'
import { createDashboardReads } from './hub-reads'
import { useKitHubConnection, useKitPlace } from './kit-parts'
import { NativeDashboardHost, PERSON } from './native-host'
import { readStateOf } from './screen-state'
import { Loading, StateView } from './StateViews'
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

function OpenDashboard({
  id,
  reads,
}: {
  readonly id: string
  readonly reads: Reads
}): ReactElement {
  const text = useWords()
  const queries = useQueryClient()
  const link = useKitHubConnection().status
  const read = useQuery({
    ...dashboardQuery(PERSON, id, reads),
    enabled: link === 'connected',
  })
  const answer = read.data
  const gone = answer?.status === 'not-found'
  // Deleted since the list was read: the list is asked again, and the choice falls back.
  useEffect(() => {
    if (gone) readAgain(queries, PERSON, id)
  }, [gone, queries, id])
  const state = readStateOf(read, link)
  if (state !== 'ready' || !answer) {
    return <StateView state={state} onRetry={() => void read.refetch()} />
  }
  if (answer.status !== 'ok') return <EmptyState title={text('dashboardsApp.gone')} />
  return (
    <>
      {answer.dashboard.content.pages.map((page) => (
        <DashboardPageList key={page.id} page={page} />
      ))}
    </>
  )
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

function Dashboards(): ReactElement {
  const { colors, spacing, typography } = useKitTheme()
  const text = useWords()
  const client = useCapClient()
  const reads = useMemo(() => createDashboardReads(client), [client])
  const link = useKitHubConnection().status
  // Nothing is asked of a hub that is not there: it is asked when it is.
  const list = useQuery({ ...dashboardListQuery(PERSON, reads), enabled: link === 'connected' })
  const place = useKitPlace('dashboard')
  useReadAgainOnReturn()

  const retry = (): void => void list.refetch()
  const state = readStateOf(list, link)
  const dashboards = list.data
  if (state !== 'ready' || !dashboards) return <StateView state={state} onRetry={retry} />
  if (!place.ready) return <Loading />
  const chosen = dashboards.find(({ id }) => id === place.value) ?? dashboards[0]
  const stale = link === 'offline' || list.isError
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {stale ? <StaleNote onRetry={retry} /> : null}
      {chosen ? (
        <>
          <DashboardNames dashboards={dashboards} chosenId={chosen.id} onChoose={place.set} />
          <KitScreenScroll contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: typography.size.sm }}>
              {text('dashboardsApp.notDrawn')}
            </Text>
            <OpenDashboard key={chosen.id} id={chosen.id} reads={reads} />
          </KitScreenScroll>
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
