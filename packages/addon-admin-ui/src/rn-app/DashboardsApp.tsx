/**
 * The dashboards of the hub on the phone: the pages of the open one on top, the chosen page below, both
 * remembered for the person. It reads only while it is looked at. A person who may change the open
 * dashboard arranges it here, on a viewer that has the grid for it; an older one stays read-only.
 */

import {
  EmptyState,
  KitScreenScroll,
  useCapClient,
  useKitFrameActive,
  useKitTheme,
} from '@dominevo/viewer-kit'
import { dashboardBackgroundOf } from '@dominevo/types/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type Dispatch,
  type ReactElement,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { View } from 'react-native'
import type { Dashboard, DashboardSummary } from '../dashboards/data/port'
import { dashboardListQuery, dashboardQuery, readAgain } from '../dashboards/data/use-dashboards'
import { chosenPageOf, keptPages, rememberedPages } from './chosen-page'
import { CommandNotes, CommandQuestion } from './commands/CommandSurface'
import { type Commander, useCommander } from './commands/use-commander'
import { DashboardsSheet } from './DashboardsSheet'
import { EditDashboard } from './edit/EditDashboard'
import { createDashboardReads } from './hub-reads'
import { KitEditGrid, useKitHubConnection, useKitPlace } from './kit-parts'
import { NativeDashboardHost, PERSON } from './native-host'
import { PageNames } from './PageNames'
import { DashboardPageView } from './page/DashboardPageView'
import { PageBackground } from './page/PageBackground'
import { useReturn } from './page/use-return'
import { StaleNote } from './StaleNote'
import { Loading, StateView } from './StateViews'
import { readStateOf } from './screen-state'
import { CoveredContext } from './tiles/covered'
import { useWords } from './words'

type Reads = ReturnType<typeof createDashboardReads>

/** The read of the open dashboard: the screen needs it too, to say that what it shows is old. */
function useOpenDashboard(id: string | undefined, reads: Reads) {
  const link = useKitHubConnection().status
  const seen = useKitFrameActive()
  return useQuery({
    ...dashboardQuery(PERSON, id ?? '', reads),
    enabled: id !== undefined && link === 'connected' && seen,
  })
}

/** The dashboard and the page a person began to arrange. */
interface EditStart {
  readonly dashboard: Dashboard
  readonly pageId: string
}

interface OpenDashboardProps {
  readonly summary: DashboardSummary
  readonly read: ReturnType<typeof useOpenDashboard>
  readonly reads: Reads
  readonly page: string | undefined
  readonly onPage: (pageId: string) => void
  readonly onOpenDashboards: () => void
  readonly since: number | null
  readonly commander: Commander
  readonly sheet: number | null
  readonly onSheet: Dispatch<SetStateAction<number | null>>
}

function OpenDashboard({
  summary,
  read,
  reads,
  page,
  onPage,
  onOpenDashboards,
  since,
  commander,
  sheet,
  onSheet,
}: OpenDashboardProps): ReactElement {
  const { spacing } = useKitTheme()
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
  const pageTitles = useMemo(
    () => new Map(content?.pages.map((one) => [one.id, one.title] as const) ?? []),
    [content],
  )
  // What the person began from: a read that lands meanwhile does not start the draft again.
  const [editing, setEditing] = useState<EditStart | null>(null)
  const held = state === 'ready' && answer?.status === 'ok' ? answer.dashboard : null
  // The rule of the web page: whoever was not only let to look. The hub judges every save again.
  const editable = KitEditGrid !== undefined && held?.access !== 'view' && link === 'connected'
  if (editing) {
    return (
      <EditDashboard
        dashboard={editing.dashboard}
        pageId={editing.pageId}
        judge={reads.judgeConditions}
        old={link === 'offline' || read.isError}
        since={since}
        commander={commander}
        sheet={sheet}
        onSheet={onSheet}
        onDone={(pageId) => {
          setEditing(null)
          onPage(pageId)
        }}
      />
    )
  }
  return (
    <PageBackground preset={shown ? dashboardBackgroundOf(shown) : null}>
      <PageNames
        pages={names}
        chosenId={chosen?.id ?? ''}
        onChoose={onPage}
        onOpenDashboards={onOpenDashboards}
        opensLabel={text('dashboardsApp.openDashboards')}
        editLabel={text('dashboardsApp.edit.open')}
        onEdit={
          held !== null && editable && shown
            ? () => setEditing({ dashboard: held, pageId: shown.id })
            : undefined
        }
      />
      <CommandNotes commander={commander} />
      <KitScreenScroll contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        {state !== 'ready' || !answer ? (
          <StateView state={state} onRetry={() => void read.refetch()} />
        ) : shown ? (
          <DashboardPageView
            key={shown.id}
            page={shown}
            judge={reads.judgeConditions}
            old={link === 'offline' || read.isError}
            since={since}
            commander={commander}
            sheet={sheet}
            onSheet={onSheet}
            pageTitles={pageTitles}
            onPage={onPage}
          />
        ) : (
          <EmptyState title={text('dashboardsApp.gone')} />
        )}
      </KitScreenScroll>
    </PageBackground>
  )
}

function Dashboards(): ReactElement {
  const { colors } = useKitTheme()
  const text = useWords()
  const client = useCapClient()
  const reads = useMemo(() => createDashboardReads(client), [client])
  const link = useKitHubConnection().status
  // Nothing is asked of a hub that is not there: it is asked when it is.
  const seen = useKitFrameActive()
  const list = useQuery({
    ...dashboardListQuery(PERSON, reads),
    enabled: link === 'connected' && seen,
  })
  const place = useKitPlace('dashboard')
  const pagePlace = useKitPlace('page')
  const [choosing, setChoosing] = useState(false)
  const since = useReturn()
  // Above the pages: what was sent is waited for, and told, whatever is looked at.
  const commander = useCommander()
  const [sheet, setSheet] = useState<number | null>(null)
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
          <CoveredContext.Provider
            value={sheet !== null || choosing || commander.question !== null}
          >
            <OpenDashboard
              key={chosen.id}
              summary={chosen}
              read={open}
              reads={reads}
              page={pages[chosen.id]}
              onPage={(pageId) =>
                pagePlace.set(keptPages({ ...pages, [chosen.id]: pageId }, dashboards))
              }
              onOpenDashboards={() => setChoosing(true)}
              since={since}
              commander={commander}
              sheet={sheet}
              onSheet={setSheet}
            />
          </CoveredContext.Provider>
          {/* Over an open sheet the sheet itself asks. */}
          {sheet === null ? <CommandQuestion commander={commander} /> : null}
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
