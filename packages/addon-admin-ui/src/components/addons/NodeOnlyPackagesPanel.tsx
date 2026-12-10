import type { PackageInstallation } from '@dominevo/types'
import { Badge, TEXT_SECTION_LABEL, useAddonsListInstallations } from '@dominevo/ui-library'
import { Package } from 'lucide-react'
import {
  AddonUninstallControls,
  ALL_PACKAGES,
  INSTALLATIONS_STALE_MS,
  type UninstallTargetNode,
} from './AddonUninstallControls'
import { useTranslation } from 'react-i18next'
import { isSelfManagedPackage } from '../../lib/framework-packages'

export interface NodeOnlyPackageGroup {
  readonly packageName: string
  readonly rows: readonly PackageInstallation[]
}

/**
 * Agent copies of packages the hub does not install, for the selected node (an
 * agent) or for every agent (the hub view). These are what the hub-driven
 * Addons list cannot show — the card list is the HUB's packages — and exactly
 * what an uninstall on the hub alone used to leave behind (decoder-ffmpeg on
 * both agents, 2026-10-08).
 */
export function groupNodeOnlyPackages(
  installations: readonly PackageInstallation[],
  selectedNode: UninstallTargetNode,
): readonly NodeOnlyPackageGroup[] {
  const groups = new Map<string, PackageInstallation[]>()
  for (const row of installations) {
    if (row.isHub || row.onHub || isSelfManagedPackage(row.packageName)) continue
    if (!selectedNode.isHub && row.nodeId !== selectedNode.id) continue
    const rows = groups.get(row.packageName) ?? []
    rows.push(row)
    groups.set(row.packageName, rows)
  }
  return [...groups]
    .map(([packageName, rows]) => ({ packageName, rows }))
    .sort((a, b) => a.packageName.localeCompare(b.packageName))
}

export function NodeOnlyPackagesPanel({ selectedNode }: { selectedNode: UninstallTargetNode }) {
  const { t } = useTranslation()
  const { data } = useAddonsListInstallations(ALL_PACKAGES, {
    staleTime: INSTALLATIONS_STALE_MS,
  })
  // Only a query that ANSWERED may say what is (not) there (D315).
  if (data === undefined) return null
  const groups = groupNodeOnlyPackages(data.installations, selectedNode)
  const unreachable = data.unreachable.filter(
    (u) => selectedNode.isHub || u.nodeId === selectedNode.id,
  )
  if (groups.length === 0 && unreachable.length === 0) return null

  return (
    <section
      aria-labelledby="addons-section-agent-only"
      data-testid="addons-section-agent-only"
      className="min-w-0 space-y-2"
    >
      <h2 id="addons-section-agent-only" className={TEXT_SECTION_LABEL}>
        {selectedNode.isHub
          ? t('addons.nodeOnlyPackagesPanel.agentOnly', 'Agent-only')
          : t('addons.nodeOnlyPackagesPanel.agentOnlyOn', 'Agent-only on {{name}}', {
              name: selectedNode.name,
            })}
      </h2>
      <p className="text-caption text-foreground-subtle">
        {t(
          'addons.nodeOnlyPackagesPanel.installedOnAgentsButNot',
          'Installed on agents but not on the hub',
        )}
      </p>
      {unreachable.length > 0 && (
        <p className="text-caption text-warning">
          {t('addons.nodeOnlyPackagesPanel.unreachable', {
            nodes: unreachable.map((u) => u.nodeId).join(', '),
          })}
        </p>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
        {groups.map((group) => (
          <article
            key={group.packageName}
            data-testid={`addon-card-agent-only-${group.packageName}`}
            className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary-text">
                <Package className="h-4 w-4" aria-hidden />
              </span>
              <p className="min-w-0 flex-1 break-all font-mono text-xs font-semibold text-foreground">
                {group.packageName}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {group.rows.map((r) => (
                <Badge key={r.nodeId} variant={r.isOnline ? 'neutral' : 'warning'} size="sm">
                  {`${r.nodeName}${r.version !== null ? ` ${r.version}` : ''}${r.isOnline ? '' : ' (offline)'}`}
                </Badge>
              ))}
            </div>
            <div className="flex justify-end">
              <AddonUninstallControls
                packageName={group.packageName}
                displayName={group.packageName}
                selectedNode={selectedNode}
                hideNodeAction={selectedNode.isHub}
              />
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}
