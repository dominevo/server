/** The dashboards app in view mode: the dashboard of the address, else the first of the list. */
import { type DashboardBreakpoint, dashboardBackgroundOf } from '@dominevo/types/client'
import { DeviceQuickDetailProvider } from '@dominevo/ui-library'
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../contexts/auth-context'
import type { Dashboard } from '../data/port'
import { useDashboardChanges } from '../data/use-dashboard-changes'
import { useDashboard, useDashboardList } from '../data/use-dashboards'
import { DeviceDetailSheet, useDeviceDetailSheet } from '../detail/DeviceDetailSheet'
import { EditorPage } from '../edit/EditorPage'
import { breakpointOf } from '../model/breakpoints'
import { type WidgetTaps, WidgetTapsContext } from '../widgets/Tap'
import { useElementSize } from '../widgets/use-element-size'
import { DashboardHeader, PageTabs } from './DashboardHeader'
import { DashboardListSheet } from './DashboardListSheet'
import { type DashboardBase, dashboardPath, EDITOR_OVER_VIEW } from './dashboard-path'
import { PageBackground } from './PageBackground'
import { PageCanvas } from './PageCanvas'
import { DashboardNotFound, LoadingPage, NoDashboards, ReadFailed } from './states'
import { useNewDashboard } from './use-new-dashboard'

interface ViewProps {
  readonly callerId: string
  readonly base: DashboardBase
  readonly breakpoint: DashboardBreakpoint
}

/** No dashboard in the address: the first one is opened. */
function FirstDashboard({ callerId, base, breakpoint }: ViewProps): ReactNode {
  const list = useDashboardList(callerId)
  const create = useNewDashboard(callerId, base, breakpoint, true)
  if (list.data) {
    const [first] = list.data
    if (!first) return <NoDashboards onNew={() => void create()} />
    return <Navigate to={dashboardPath(base, first.id)} replace />
  }
  if (list.isError) return <ReadFailed error={list.error} onRetry={() => void list.refetch()} />
  return <LoadingPage />
}

interface OpenDashboardProps extends ViewProps {
  readonly dashboard: Dashboard
  readonly pageId: string | undefined
}

function OpenDashboard(props: OpenDashboardProps): ReactNode {
  const { callerId, base, breakpoint, dashboard, pageId } = props
  const { content, id } = dashboard
  const navigate = useNavigate()
  const create = useNewDashboard(callerId, base, breakpoint)
  const title = useRef<HTMLButtonElement>(null)
  const [listed, setListed] = useState(false)
  const close = useCallback(() => setListed(false), [])
  const narrow = breakpoint === 'phone'
  const sheet = useDeviceDetailSheet()
  const openDevice = sheet.open
  const taps = useMemo<WidgetTaps>(
    () => ({
      pageTitle: (target) => content.pages.find((one) => one.id === target)?.title,
      openPage: (target) => void navigate(dashboardPath(base, id, target)),
      openDevice,
    }),
    [content, navigate, base, id, openDevice],
  )
  const page = content.pages.find((one) => one.id === pageId) ?? content.pages[0]
  const openEditor = (): void =>
    void navigate(`${dashboardPath(base, id, page?.id)}?edit`, { state: EDITOR_OVER_VIEW })
  const tabs = page && content.pages.length > 1 && (
    <PageTabs
      base={base}
      dashboardId={id}
      pages={content.pages}
      currentId={page.id}
      narrow={narrow}
    />
  )
  return (
    <div className="relative isolate flex min-h-full flex-1 flex-col">
      <PageBackground preset={page ? dashboardBackgroundOf(page) : null} />
      <DashboardHeader
        titleRef={title}
        content={content}
        narrow={narrow}
        onShowList={() => setListed(true)}
        tabs={tabs}
        onEdit={dashboard.access === 'view' ? undefined : openEditor}
      />
      {narrow && tabs && <div className="flex px-3.5 pt-3">{tabs}</div>}
      <div className={narrow ? 'px-3.5 pb-6 pt-3' : 'px-5 pb-6 pt-5.5'}>
        {page && (
          <WidgetTapsContext.Provider value={taps}>
            {/* A card of the library opens the detail too, not the card of the admin around it. */}
            <DeviceQuickDetailProvider open={openDevice}>
              <PageCanvas
                key={page.id}
                callerId={callerId}
                page={page}
                breakpoint={breakpoint}
                onEdit={dashboard.access === 'view' ? undefined : openEditor}
              />
            </DeviceQuickDetailProvider>
          </WidgetTapsContext.Provider>
        )}
      </div>
      {sheet.deviceId !== null && (
        <DeviceDetailSheet callerId={callerId} deviceId={sheet.deviceId} onClose={sheet.close} />
      )}
      {listed && (
        <DashboardListSheet
          anchor={title}
          narrow={narrow}
          callerId={callerId}
          currentId={id}
          onClose={close}
          onOpen={(next) => {
            close()
            if (next !== id) void navigate(dashboardPath(base, next))
          }}
          onDeleted={(gone) => {
            if (gone !== id) return
            close()
            void navigate(base, { replace: true })
          }}
          onNew={() => {
            close()
            void create()
          }}
        />
      )}
    </div>
  )
}

interface DashboardByIdProps extends ViewProps {
  readonly id: string
  readonly pageId: string | undefined
}

interface DashboardAtProps extends DashboardByIdProps {
  readonly width: number
}

/** `?edit` opens the editor, which sends back here who may not edit. */
function DashboardAt({ width, breakpoint, ...at }: DashboardAtProps): ReactNode {
  const [asked] = useSearchParams()
  if (asked.has('edit')) return <EditorPage {...at} width={width} />
  return <DashboardById {...at} breakpoint={breakpoint} />
}

function DashboardById({ id, ...view }: DashboardByIdProps): ReactNode {
  const navigate = useNavigate()
  const read = useDashboard(view.callerId, id)
  if (!read.data) {
    if (read.isError) return <ReadFailed error={read.error} onRetry={() => void read.refetch()} />
    return <LoadingPage />
  }
  if (read.data.status === 'not-found') {
    return <DashboardNotFound onShowAll={() => void navigate(view.base)} />
  }
  return <OpenDashboard {...view} dashboard={read.data.dashboard} />
}

/** Of the view and of the editor alike; the editor's draft is not touched by what is read. */
function ReadChanges({ callerId }: Pick<ViewProps, 'callerId'>): ReactNode {
  useDashboardChanges(callerId)
  return null
}

export interface DashboardPageProps {
  readonly base: DashboardBase
}

export function DashboardPage({ base }: DashboardPageProps): ReactNode {
  const { id, pageId } = useParams()
  const { user } = useAuth()
  // The width of the page, not of the window: the admin menu takes its share.
  const { ref, size } = useElementSize<HTMLDivElement>()
  if (!user) return null
  return (
    <div ref={ref} data-testid="dashboard-page" className="flex min-h-full flex-col bg-background">
      <ReadChanges callerId={user.id} />
      {size === null ? null : id === undefined ? (
        <FirstDashboard callerId={user.id} base={base} breakpoint={breakpointOf(size.width)} />
      ) : (
        <DashboardAt
          key={id}
          callerId={user.id}
          base={base}
          id={id}
          pageId={pageId}
          width={size.width}
          breakpoint={breakpointOf(size.width)}
        />
      )}
    </div>
  )
}
