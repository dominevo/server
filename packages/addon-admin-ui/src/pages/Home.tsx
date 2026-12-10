/**
 * Home — the system's health at a glance.
 *
 * The page is a list of `HomeSection`s (`HOME_SECTIONS`): a title, an icon, the
 * page that owns the numbers and a body. A dashboard that comes later appends
 * widget sections to the array; nothing else changes. Every body reads queries
 * the owning page already uses (no new capability method, no per-device
 * fan-out) and draws three states apart: a skeleton while the query has not
 * answered, "unavailable" when it failed, the section's own empty line when it
 * answered with nothing (D315, D393). Every number links to the page that owns
 * it.
 */
import type { Alert, Job, TopologyNode } from '@dominevo/types'
import {
  EmptyState,
  Progress,
  SectionCard,
  Skeleton,
  StatusBadge,
  useAddonsListUpdates,
  useAlertsList,
  useClusterTopology,
  useDeviceManagerListAll,
  useIntegrationsList,
  useJobsList,
  useStorageListLocations,
} from '@dominevo/ui-library'
import {
  Activity,
  Bell,
  Camera,
  HardDrive,
  House,
  Network,
  Plug,
  RefreshCw,
  Server,
  Video,
  type LucideIcon,
} from 'lucide-react'
import { type ComponentType, type ReactElement, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { AdminPage } from '../components/AdminPage'
import { jobKindLabelKey } from '../components/activity/job-model'
import { alertAction, type UsableAlertAction } from '../components/ui/critical-alerts'
import { CameraAssignmentsTable } from '../components/pipeline/CameraAssignmentsTable'
import i18n from '../i18n/index'
import { NodeCards } from './home-nodes'
import {
  type Answer,
  type CameraRow,
  type IntegrationRow,
  type LocationRow,
  answerOf,
  HOME_JOBS_TOP,
  openAlerts,
  runningJobs,
  sortIntegrations,
  summariseCameras,
  summariseLocations,
  summariseNodes,
} from './home-model'

export interface HomeSection {
  readonly id: string
  readonly titleKey: string
  readonly titleFallback: string
  readonly icon: LucideIcon
  /** The page that owns the section's numbers; absent when no page owns them. */
  readonly link?: {
    readonly to: string
    readonly labelKey: string
    readonly labelFallback: string
  }
  readonly Body: ComponentType
  /** Spans every column of the grid (a table needs the width). */
  readonly wide?: boolean
}

// ── Shared pieces ────────────────────────────────────────────────────

function SectionSkeleton(): ReactElement {
  return (
    <div className="space-y-2 p-3" data-testid="home-skeleton">
      <Skeleton className="h-6 w-24" />
      <Skeleton className="h-4 w-48" />
    </div>
  )
}

function Unavailable(): ReactElement {
  const { t } = useTranslation()
  return (
    <p className="p-3 text-sm text-foreground-muted" data-testid="home-unavailable">
      {t('home.unavailable', 'Unavailable')}
    </p>
  )
}

interface AnsweredProps<T> {
  readonly answer: Answer<T>
  readonly children: (data: T) => ReactNode
}

/** The one place a section decides between skeleton, unavailable and its body. */
function Answered<T>({ answer, children }: AnsweredProps<T>): ReactElement {
  if (answer.kind === 'pending') return <SectionSkeleton />
  if (answer.kind === 'failed') return <Unavailable />
  return <>{children(answer.data)}</>
}

function Count({ testId, children }: { readonly testId: string; readonly children: ReactNode }) {
  return (
    <p className="px-3 pt-3 text-lg font-semibold text-foreground" data-testid={testId}>
      {children}
    </p>
  )
}

function NamedList({ children }: { readonly children: ReactNode }): ReactElement {
  return <ul className="divide-y divide-border-subtle px-3 pb-2 pt-1 text-sm">{children}</ul>
}

const ROW = 'flex items-center justify-between gap-2 py-1.5'

// ── Nodes ────────────────────────────────────────────────────────────

function NodesBody(): ReactElement {
  const { t } = useTranslation()
  const topology = useClusterTopology()
  return (
    <Answered answer={answerOf({ ...topology, data: topology.nodes })}>
      {(nodes: readonly TopologyNode[]) => {
        const summary = summariseNodes(nodes)
        return (
          <>
            <Count testId="home-nodes-count">
              {t('home.onlineOfTotal', '{{online}} of {{total}} online', {
                online: summary.online,
                total: summary.total,
              })}
            </Count>
            {summary.mismatched.length > 0 && (
              <NamedList>
                {summary.mismatched.map(({ node, version }) => (
                  <li key={node.id} className={ROW}>
                    <Link to={`/system/nodes?node=${encodeURIComponent(node.id)}`}>
                      {node.name}
                    </Link>
                    <span className="text-xs text-warning">
                      {t(
                        'home.nodes.versionDiffers',
                        'Version differs from the hub ({{version}})',
                        {
                          version,
                        },
                      )}
                    </span>
                  </li>
                ))}
              </NamedList>
            )}
            <NodeCards nodes={nodes} />
          </>
        )
      }}
    </Answered>
  )
}

// ── Cameras ──────────────────────────────────────────────────────────

function CamerasBody(): ReactElement {
  const { t } = useTranslation()
  const devices = useDeviceManagerListAll({ projection: 'slim' })
  return (
    <Answered answer={answerOf(devices)}>
      {(list) => {
        const summary = summariseCameras(list as readonly CameraRow[])
        if (summary.total + summary.switchedOff === 0) {
          return <EmptyState icon={Camera} title={t('home.cameras.none', 'No cameras yet')} />
        }
        return (
          <>
            <Count testId="home-cameras-count">
              {t('home.onlineOfTotal', '{{online}} of {{total}} online', {
                online: summary.online,
                total: summary.total,
              })}
            </Count>
            <NamedList>
              {summary.offline.map((c) => (
                <li key={c.id} className={ROW}>
                  <Link to={`/devices/${c.id}`}>{c.name}</Link>
                  <StatusBadge status="offline" />
                </li>
              ))}
            </NamedList>
            {summary.switchedOff > 0 && (
              <p className="px-3 pb-3 text-xs text-foreground-muted" data-testid="home-cameras-off">
                {t('home.cameras.off', '{{n}} switched off', {
                  n: summary.switchedOff,
                })}
              </p>
            )}
          </>
        )
      }}
    </Answered>
  )
}

// ── Brokers & integrations ───────────────────────────────────────────

function IntegrationsBody(): ReactElement {
  const { t } = useTranslation()
  const integrations = useIntegrationsList(undefined)
  return (
    <Answered answer={answerOf(integrations)}>
      {(list) => {
        const rows = sortIntegrations(list as readonly IntegrationRow[])
        if (rows.length === 0) {
          return (
            <EmptyState
              icon={Plug}
              title={t('home.integrations.none', 'No integrations installed')}
            />
          )
        }
        return (
          <ul className="divide-y divide-border-subtle px-3 py-1 text-sm">
            {rows.map(({ row, health }) => (
              <li key={row.id} className={ROW} data-testid="home-integration-row">
                <Link to={`/integrations/${encodeURIComponent(row.addonId)}`}>{row.name}</Link>
                <StatusBadge status={health} />
              </li>
            ))}
          </ul>
        )
      }}
    </Answered>
  )
}

// ── Alerts ───────────────────────────────────────────────────────────

const SEVERITY_TEXT: Readonly<Record<Alert['severity'], string>> = {
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-danger',
  critical: 'text-danger',
}

function AlertTitle({ alert }: { readonly alert: Alert }): ReactElement {
  const action: UsableAlertAction | undefined = alertAction(alert)
  const href = action?.href
  if (href === undefined || action === undefined) return <span>{alert.title}</span>
  // A hub-served address (an OAuth start) needs a full navigation, not the router.
  if (href.startsWith('/addon/') && href.includes('/oauth/'))
    return <a href={href}>{alert.title}</a>
  return <Link to={href}>{alert.title}</Link>
}

function AlertsBody(): ReactElement {
  const { t } = useTranslation()
  const alerts = useAlertsList({ limit: 50 })
  return (
    <Answered answer={answerOf(alerts)}>
      {(list) => {
        const open = openAlerts(list as readonly Alert[])
        if (open.length === 0) {
          return <EmptyState icon={Bell} title={t('home.alerts.none', 'No open alerts')} />
        }
        return (
          <NamedList>
            {open.map((a) => (
              <li key={a.id} className="py-1.5" data-testid="home-alert-row">
                <div className="flex items-center justify-between gap-2">
                  <AlertTitle alert={a} />
                  <span className={`text-xs ${SEVERITY_TEXT[a.severity]}`}>
                    {t(`home.alerts.severity.${a.severity}`, a.severity)}
                  </span>
                </div>
                {a.message.trim() !== '' && (
                  <p
                    className="mt-0.5 line-clamp-2 text-xs text-foreground-muted"
                    data-testid="home-alert-message"
                  >
                    {a.message}
                  </p>
                )}
              </li>
            ))}
          </NamedList>
        )
      }}
    </Answered>
  )
}

// ── Updates ──────────────────────────────────────────────────────────

const UPDATES_TOP = 3

function UpdatesBody(): ReactElement {
  const { t } = useTranslation()
  // Without a nodeId the roster is the hub's. Per-node rosters are one query per
  // node, which the Addons page owns; Home stays one read.
  const updates = useAddonsListUpdates({})
  return (
    <Answered answer={answerOf(updates)}>
      {(list) => {
        const offers = list.filter((u) => u.blockedBy === undefined)
        return (
          <>
            <Count testId="home-updates-count">
              {offers.length === 0
                ? t('home.updates.upToDate', 'Up to date')
                : t('home.updates.available', '{{n}} available', {
                    n: offers.length,
                  })}
            </Count>
            <NamedList>
              {offers.slice(0, UPDATES_TOP).map((u) => (
                <li key={u.name} className={ROW}>
                  <span>{u.name}</span>
                  <span className="text-xs text-foreground-muted">{u.latestVersion}</span>
                </li>
              ))}
            </NamedList>
          </>
        )
      }}
    </Answered>
  )
}

// ── Storage ──────────────────────────────────────────────────────────

function usedTone(percent: number): 'primary' | 'warning' | 'danger' {
  if (percent >= 90) return 'danger'
  if (percent >= 80) return 'warning'
  return 'primary'
}

function StorageBody(): ReactElement {
  const { t } = useTranslation()
  const locations = useStorageListLocations({})
  return (
    <Answered answer={answerOf(locations)}>
      {(list) => {
        const rows = summariseLocations(list as readonly LocationRow[])
        if (rows.length === 0) {
          return (
            <EmptyState icon={HardDrive} title={t('home.storage.none', 'No storage locations')} />
          )
        }
        return (
          <ul className="space-y-2 p-3 text-sm">
            {rows.map((l) => (
              <li key={l.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span>{l.name}</span>
                  {l.usedPercent === null ? (
                    <span className="text-xs text-foreground-muted">
                      {t('home.storage.unknown', 'Unknown')}
                    </span>
                  ) : (
                    <span className="text-xs text-foreground-muted">
                      {t('home.storage.used', '{{percent}}%', {
                        percent: l.usedPercent,
                      })}
                    </span>
                  )}
                </div>
                {l.usedPercent !== null && (
                  <Progress value={l.usedPercent} tone={usedTone(l.usedPercent)} />
                )}
              </li>
            ))}
          </ul>
        )
      }}
    </Answered>
  )
}

// ── Running jobs ─────────────────────────────────────────────────────

const JOBS_LIMIT = 100
const JOBS_POLL_MS = 5_000

function jobTitle(job: Job): string {
  const kindLabel = i18n.t(jobKindLabelKey(job), { defaultValue: job.kind })
  return i18n.exists(job.titleKey) ? i18n.t(job.titleKey, job.titleParams) : kindLabel
}

function JobsBody(): ReactElement {
  const { t } = useTranslation()
  const jobs = useJobsList(
    { states: ['running'], limit: JOBS_LIMIT },
    { refetchInterval: JOBS_POLL_MS },
  )
  return (
    <Answered answer={answerOf(jobs)}>
      {(list) => {
        const running = runningJobs(list as readonly Job[])
        return (
          <>
            <Count testId="home-jobs-count">
              {t('home.jobs.count', '{{n}} running', { n: running.length })}
            </Count>
            <NamedList>
              {running.slice(0, HOME_JOBS_TOP).map((j) => (
                <li key={j.jobId} className={ROW}>
                  <span>{jobTitle(j)}</span>
                </li>
              ))}
            </NamedList>
          </>
        )
      }}
    </Answered>
  )
}

// ── Cameras and pipeline ─────────────────────────────────────────────

/** Every camera: where it runs, its live status and its recording, in the Pipeline page's table. */
function CameraPipelineBody(): ReactElement {
  return (
    <div className="p-3" data-testid="home-camera-pipeline">
      <CameraAssignmentsTable variant="overview" />
    </div>
  )
}

// ── The section list ─────────────────────────────────────────────────

/** The page's sections, in order. A later dashboard appends its widgets here. */
export const HOME_SECTIONS: readonly HomeSection[] = [
  {
    id: 'nodes',
    titleKey: 'home.section.nodes',
    titleFallback: 'Nodes',
    icon: Server,
    link: {
      to: '/system/nodes',
      labelKey: 'home.link.nodes',
      labelFallback: 'View nodes',
    },
    Body: NodesBody,
  },
  {
    id: 'cameras',
    titleKey: 'home.section.cameras',
    titleFallback: 'Cameras',
    icon: Camera,
    link: {
      to: '/devices',
      labelKey: 'home.link.cameras',
      labelFallback: 'View cameras',
    },
    Body: CamerasBody,
  },
  {
    id: 'integrations',
    titleKey: 'home.section.integrations',
    titleFallback: 'Brokers & integrations',
    icon: Network,
    link: {
      to: '/integrations',
      labelKey: 'home.link.integrations',
      labelFallback: 'View integrations',
    },
    Body: IntegrationsBody,
  },
  {
    id: 'alerts',
    titleKey: 'home.section.alerts',
    titleFallback: 'Alerts',
    icon: Bell,
    Body: AlertsBody,
  },
  {
    id: 'updates',
    titleKey: 'home.section.updates',
    titleFallback: 'Hub updates',
    icon: RefreshCw,
    link: {
      to: '/system/addons',
      labelKey: 'home.link.updates',
      labelFallback: 'View addons',
    },
    Body: UpdatesBody,
  },
  {
    id: 'storage',
    titleKey: 'home.section.storage',
    titleFallback: 'Storage',
    icon: HardDrive,
    link: {
      to: '/system/storage',
      labelKey: 'home.link.storage',
      labelFallback: 'View storage',
    },
    Body: StorageBody,
  },
  {
    id: 'jobs',
    titleKey: 'home.section.jobs',
    titleFallback: 'Running jobs',
    icon: Activity,
    link: {
      to: '/system/diagnostics?tab=jobs',
      labelKey: 'home.link.jobs',
      labelFallback: 'View jobs',
    },
    Body: JobsBody,
  },
  {
    id: 'camera-pipeline',
    titleKey: 'home.section.cameraPipeline',
    titleFallback: 'Cameras and pipeline',
    icon: Video,
    link: {
      to: '/detection',
      labelKey: 'home.link.cameraPipeline',
      labelFallback: 'View pipeline',
    },
    Body: CameraPipelineBody,
    wide: true,
  },
]

function HomeSectionCard({ section }: { readonly section: HomeSection }): ReactElement {
  const { t } = useTranslation()
  const { Body, link } = section
  return (
    <SectionCard
      headingId={`home-${section.id}`}
      testId={`home-section-${section.id}`}
      title={t(section.titleKey, section.titleFallback)}
      icon={section.icon}
      actions={
        link === undefined ? undefined : (
          <Link to={link.to} className="text-xs text-primary-text hover:underline">
            {t(link.labelKey, link.labelFallback)}
          </Link>
        )
      }
    >
      <Body />
    </SectionCard>
  )
}

export function HomePage(): ReactElement {
  const { t } = useTranslation()
  return (
    <AdminPage
      icon={House}
      title={t('home.title', 'Home')}
      subtitle={t('home.subtitle', 'The state of the system at a glance')}
    >
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {HOME_SECTIONS.map((section) =>
          section.wide === true ? (
            <div key={section.id} className="min-w-0 md:col-span-2 xl:col-span-3">
              <HomeSectionCard section={section} />
            </div>
          ) : (
            <HomeSectionCard key={section.id} section={section} />
          ),
        )}
      </div>
    </AdminPage>
  )
}
