/**
 * The Overview and Settings tabs of the addon detail window. Overview says what
 * is wrong, where the addon runs and what it provides; Settings holds what the
 * operator can change.
 */

import { Badge, Button, DeviceExportPanel, formatLocaleTime } from '@dominevo/ui-library'
import { devicePath } from '@dominevo/types'
import { AlertOctagon, ArrowRight, ChevronRight } from 'lucide-react'
import { type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { addonProcessProblem } from '../../lib/addon-process-problem'
import { rosterMembers } from '../../lib/addon-roster'
import type { AddonRowModel } from '../../lib/addon-row-model'
import { systemTabHref } from '../../lib/system-page-url'
import { AddonAutoUpdateSelector } from './AddonAutoUpdateSelector'
import { AddonRetryButton } from './AddonCardParts'
import { AddonClusterSettings } from './AddonClusterSettings'
import { useNewInUpdate } from './AddonDocsTabs'
import type { AddonListItem, AddonManifest } from './addon-types'

const SUBHEAD = 'text-[10px] font-medium uppercase tracking-wide text-foreground-subtle'

function capabilityName(cap: AddonManifest['capabilities'][number]): string {
  return typeof cap === 'string' ? cap : cap.name
}

function declaresDeviceExport(manifest: AddonManifest): boolean {
  return manifest.capabilities.some((cap) => capabilityName(cap) === 'device-export')
}

/** Registry install when not explicitly local or upload (absent means npm). */
function isRegistryInstall(installSource: AddonListItem['installSource']): boolean {
  return installSource !== 'local' && installSource !== 'upload'
}

function HealthBanner({ addon }: { readonly addon: AddonListItem }): ReactElement | null {
  const { t } = useTranslation()
  const health = addon.health
  const problem = addonProcessProblem(addon.process)
  const failed = health?.phase === 'failed' && !health.inGracePeriod
  if (!failed && problem === null) return null
  return (
    <div
      role="alert"
      className="space-y-1 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-xs"
    >
      {failed && health !== null && health !== undefined && (
        <div className="flex items-start gap-2">
          <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
          <div className="min-w-0">
            <div className="font-semibold text-danger">
              {t('addons.addonCard.failedToLoad', { attempt: health.retryCount })}
            </div>
            <div className="break-words font-mono text-foreground">
              {health.lastError?.message ?? t('addons.addonCard.unknownError', 'Unknown error')}
            </div>
            <div className="pt-1">
              <AddonRetryButton
                packageName={addon.manifest.packageName}
                retrying={health.retrying}
              />
            </div>
            {health.nextRetryAt !== null && !health.retrying && (
              <div className="text-[10px] text-foreground-subtle">
                {t('addons.addonCard.autoRetryAt', {
                  time: formatLocaleTime(health.nextRetryAt),
                })}
              </div>
            )}
          </div>
        </div>
      )}
      {problem !== null && (
        <div className="flex items-start gap-2">
          <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
          <div className="min-w-0">
            <div className="font-semibold text-danger">
              {t(`addons.addonCard.processProblem.${problem.kind}`)}
            </div>
            {problem.reason !== undefined && (
              <div className="break-words font-mono text-foreground">{problem.reason}</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function ClusterDeployment({ row }: { readonly row: AddonRowModel }): ReactElement | null {
  const { t } = useTranslation()
  const status = row.clusterStatus
  if (status === undefined || status.nodes.length <= 1) return null
  return (
    <div className="space-y-1.5">
      <div className={SUBHEAD}>{t('addons.addonCard.clusterDeployment', 'Cluster Deployment')}</div>
      <ul className="divide-y divide-border rounded-md border border-border">
        {status.nodes.map((node) => (
          <li key={node.nodeId} className="flex items-center gap-2 px-3 py-1.5 text-xs">
            <span className="min-w-0 flex-1 truncate font-medium text-foreground">{node.name}</span>
            <span className="font-mono text-foreground-subtle">{node.version}</span>
            {node.status === 'offline' ? (
              <Badge variant="neutral" size="sm">
                {t('common.offline', 'Offline')}
              </Badge>
            ) : node.synced ? (
              <Badge variant="success" size="sm">
                {t('common.synced', 'Synced')}
              </Badge>
            ) : (
              <Badge variant="warning" size="sm">
                {t('addons.addonCard.outdated', 'Outdated')}
              </Badge>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export interface OverviewTabProps {
  readonly row: AddonRowModel
  readonly onOpenMember: (addon: AddonListItem) => void
  readonly onOpenChangelog: () => void
}

export function AddonOverviewTab({
  row,
  onOpenMember,
  onOpenChangelog,
}: OverviewTabProps): ReactElement {
  const { t } = useTranslation()
  const members = rosterMembers(row.item)
  const isBundle = row.item.bundle !== undefined
  const newIn = useNewInUpdate(row.packageName, row.version, row.update)
  const capabilities = [
    ...new Set(members.flatMap((m) => m.manifest.capabilities.map(capabilityName))),
  ]
  return (
    <div className="space-y-4" data-testid="addon-overview">
      {members.map((member) => (
        <HealthBanner key={member.manifest.id} addon={member} />
      ))}
      {row.update !== undefined && newIn.entries.length > 0 && (
        <div className="space-y-1 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs">
          <div className="font-medium text-foreground">
            {t('addons.overview.newIn', 'New in {{version}}', { version: row.update })}
          </div>
          <p className="line-clamp-2 text-foreground-subtle">
            {t('addons.overview.newInCount', '{{count}} changelog entries since {{version}}', {
              count: newIn.entries.length,
              version: row.version,
            })}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={onOpenChangelog}>
            {t('addons.overview.openChangelog', 'Open changelog')}
            <ArrowRight className="h-3 w-3" aria-hidden />
          </Button>
        </div>
      )}
      <ClusterDeployment row={row} />
      {isBundle && (
        <div className="space-y-1.5">
          <div className={SUBHEAD}>
            {t('addons.overview.bundleComponents', 'Components ({{count}})', {
              count: members.length,
            })}
          </div>
          <ul className="divide-y divide-border rounded-md border border-border">
            {members.map((member) => (
              <li key={member.manifest.id}>
                <Button
                  type="button"
                  variant="ghost"
                  className="flex h-auto w-full items-center justify-between gap-2 rounded-none px-3 py-1.5 text-left text-xs"
                  onClick={() => onOpenMember(member)}
                >
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {member.manifest.name}
                  </span>
                  <ChevronRight
                    className="h-3.5 w-3.5 shrink-0 text-foreground-subtle"
                    aria-hidden
                  />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {capabilities.length > 0 && (
        <div className="space-y-1.5">
          <div className={SUBHEAD}>{t('addons.overview.capabilities', 'Capabilities')}</div>
          <div className="flex flex-wrap gap-1.5">
            {capabilities.map((cap) => (
              <Link key={cap} to={systemTabHref('capabilities')}>
                <Badge variant="neutral" size="sm">
                  <span className="font-mono">{cap}</span>
                </Badge>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function AddonSettingsTab({ row }: { readonly row: AddonRowModel }): ReactElement {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { manifest, installSource } = row.item.addon
  return (
    <div className="space-y-4" data-testid="addon-settings">
      <p className="text-[11px] text-foreground-subtle">
        {t(
          'addons.addonCard.clusterWideSettingsOneValue',
          'Cluster-wide settings — one value for every node. Per-node settings live under Cluster → the node → Settings.',
        )}
      </p>
      <AddonClusterSettings addonId={manifest.id} onOpen={(href) => navigate(href)} />
      {declaresDeviceExport(manifest) && (
        <div className="space-y-2">
          <div className={SUBHEAD}>{t('addons.addonCard.deviceExport', 'Device export')}</div>
          <DeviceExportPanel
            addonId={manifest.id}
            onOpenDevice={(deviceId) => navigate(devicePath(deviceId))}
          />
        </div>
      )}
      {isRegistryInstall(installSource) && (
        <div className="space-y-2">
          <div className={SUBHEAD}>{t('addons.addonCard.autoUpdate', 'Auto-Update')}</div>
          <AddonAutoUpdateSelector addonId={manifest.id} />
        </div>
      )}
      {manifest.components !== undefined && manifest.components.length > 0 && (
        <div className="space-y-2">
          <div className={SUBHEAD}>
            {t('addons.addonCard.components', { count: manifest.components.length })}
          </div>
          <div className="flex flex-wrap gap-1">
            {manifest.components.map((component) => (
              <Badge key={component} variant="neutral" size="sm">
                <span className="font-mono">{component}</span>
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
