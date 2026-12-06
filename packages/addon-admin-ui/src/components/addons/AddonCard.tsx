/**
 * One tile of the Addons grid. The whole card is a ghost button that opens the
 * detail window; the one thing that acts in place is the Update button, which
 * sits above the overlay so a click on it never opens the window.
 */
import { type ReactElement } from 'react'
import { ArrowRight, Download, Loader2, Package } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge, Button } from '@dominevo/ui-library'
import type { AddonRowModel } from '../../lib/addon-row-model'
import { rosterMembers } from '../../lib/addon-roster'
import { AddonIconTile, AddonLoadError, AddonStatusChip, addonFailure } from './AddonCardParts'
import { AddonsJobProgress } from './AddonsJobProgress'

export interface AddonCardProps {
  readonly row: AddonRowModel
  readonly busy: boolean
  readonly onOpen: () => void
  readonly onUpdate: (version: string) => void
}

/** Version, or "a -> b" when an update waits. */
export function AddonVersionText({ row }: { readonly row: AddonRowModel }): ReactElement {
  if (row.update === undefined) return <span className="font-mono">{row.version}</span>
  return (
    <span className="inline-flex items-center gap-1 font-mono">
      {row.version}
      <ArrowRight className="h-3 w-3" aria-hidden />
      <span className="text-warning">{row.update}</span>
    </span>
  )
}

export function AddonBadges({ row }: { readonly row: AddonRowModel }): ReactElement | null {
  const { t } = useTranslation()
  const members = row.item.bundle !== undefined ? rosterMembers(row.item).length : 0
  if (!row.system && !row.dev && members === 0) return null
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {row.system && (
        <Badge
          variant="neutral"
          size="sm"
          title={t(
            'addons.addonCard.systemPackageUpdatingRestartsThe',
            'System package — updating restarts the hub',
          )}
        >
          {t('addons.addonCard.system', 'System')}
        </Badge>
      )}
      {row.dev && (
        <Badge variant="info" size="sm">
          {t('addons.addonCard.dev', 'Dev')}
        </Badge>
      )}
      {members > 0 && (
        <Badge variant="primary" size="sm" icon={<Package aria-hidden />}>
          {members}
        </Badge>
      )}
    </span>
  )
}

export function AddonCard({ row, busy, onOpen, onUpdate }: AddonCardProps): ReactElement {
  const { t } = useTranslation()
  const failure = addonFailure(row.item)
  const updating = row.status === 'updating'
  return (
    <article
      data-testid={`addon-card-${row.key}`}
      className="relative flex min-w-0 flex-col gap-2 overflow-x-clip rounded-lg border border-border bg-surface p-3"
    >
      <Button
        type="button"
        variant="ghost"
        aria-label={t('addons.card.open', 'Open {{name}}', { name: row.name })}
        data-testid={`addon-card-open-${row.key}`}
        onClick={onOpen}
        className="absolute inset-0 z-0 h-auto w-auto rounded-lg p-0 focus-visible:ring-2 focus-visible:ring-primary"
      />
      <div className="pointer-events-none relative z-10 flex min-w-0 items-start gap-3">
        <AddonIconTile item={row.item} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
              {row.name}
            </p>
            <AddonStatusChip status={row.status} />
          </div>
          <p className="line-clamp-1 min-h-4 text-caption text-foreground-subtle">
            {row.description ?? ''}
          </p>
        </div>
      </div>
      <div className="pointer-events-none relative z-10 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-caption text-foreground-subtle">
        <AddonVersionText row={row} />
        {row.nodes !== null && row.nodes.total > 1 && (
          <span>
            {t('addons.card.nodes', '{{synced}}/{{total}} nodes', {
              synced: row.nodes.synced,
              total: row.nodes.total,
            })}
          </span>
        )}
        <AddonBadges row={row} />
        {row.blocked !== undefined && (
          <Badge
            variant="warning"
            size="sm"
            title={t('addons.addonCard.updateHeldTitle', {
              defaultValue: '{{latest}} is held until the server is {{required}} or newer',
              latest: row.blocked.latestVersion,
              required: row.blocked.requiredServer,
            })}
          >
            {t('addons.addonCard.requiresServer', {
              defaultValue: 'requires server ≥ {{version}}',
              version: row.blocked.requiredServer,
            })}
          </Badge>
        )}
      </div>
      {row.progress !== null && (
        <div className="pointer-events-none relative z-10">
          <AddonsJobProgress progress={row.progress} />
        </div>
      )}
      {failure !== null && (
        <AddonLoadError
          packageName={row.packageName}
          message={failure.message}
          retrying={failure.addon.health?.retrying === true}
        />
      )}
      {row.update !== undefined && (
        <div className="relative z-10 flex justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || updating}
            data-testid={`addon-card-update-${row.key}`}
            onClick={(event) => {
              event.stopPropagation()
              onUpdate(row.update ?? row.version)
            }}
          >
            {updating ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            ) : (
              <Download className="h-3 w-3" aria-hidden />
            )}
            {t('addons.addonCard.updateTo', 'Update to {{target}}', { target: row.update })}
          </Button>
        </div>
      )}
    </article>
  )
}
