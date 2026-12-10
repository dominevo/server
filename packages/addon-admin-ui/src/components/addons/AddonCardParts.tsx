/**
 * Small pieces the grid card, the table row and the detail window share: the
 * addon icon tile, the status chip and the "failed to load" line with Retry.
 */
import { AlertOctagon, Loader2, Package, Puzzle, RefreshCw } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Badge, Button, useAddonsRetryLoad } from '@dominevo/ui-library'
import type { AddonStatus, RosterItem } from '../../lib/addon-roster'
import { rosterMembers } from '../../lib/addon-roster'
import { AddonAssetIcon } from '../shared/AddonAssetIcon'
import type { AddonListItem } from './addon-types'

const ICON_TILE = 'bg-primary/10 text-primary-text'

/** The addon's own icon on a tile; a package glyph for a bundle, a puzzle piece for a single addon. */
export function AddonIconTile({
  item,
  size = 'md',
}: {
  readonly item: RosterItem
  readonly size?: 'md' | 'sm'
}) {
  const iconOwner = item.bundle?.addons.find((a) => a.manifest.icon !== undefined) ?? item.addon
  return (
    <AddonAssetIcon
      addonId={iconOwner.manifest.id}
      fallback={item.bundle !== undefined ? Package : Puzzle}
      tileClassName={ICON_TILE}
      size={size}
    />
  )
}

const STATUS_VARIANT = {
  ok: 'success',
  error: 'danger', // i18n-ignore: Badge variant name
  update: 'warning',
  updating: 'info',
  offline: 'neutral',
} as const

export function AddonStatusChip({ status }: { readonly status: AddonStatus }) {
  const { t } = useTranslation()
  const label = {
    ok: t('addons.status.ok', 'OK'),
    error: t('addons.status.error', 'Error'),
    update: t('addons.status.update', 'Update'),
    updating: t('addons.status.updating', 'Updating'),
    offline: t('addons.status.offline', 'Offline'),
  }[status]
  return (
    <Badge
      variant={STATUS_VARIANT[status]}
      size="sm"
      {...(status === 'updating' ? { icon: <Loader2 className="animate-spin" aria-hidden /> } : {})}
    >
      {label}
    </Badge>
  )
}

/** The message the card / window shows for an addon that failed to load, or null when it did not. */
export function addonFailure(item: RosterItem): { addon: AddonListItem; message: string } | null {
  for (const addon of rosterMembers(item)) {
    const health = addon.health
    if (health?.phase === 'failed' && !health.inGracePeriod) {
      return { addon, message: health.lastError?.message ?? '' }
    }
  }
  return null
}

/**
 * Retry for a package that failed to load: resets the kernel monitor's retry
 * counter and reloads the package at once (idempotent on a healthy addon).
 */
export function AddonRetryButton({
  packageName,
  retrying,
}: {
  readonly packageName: string
  readonly retrying: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const retry = useAddonsRetryLoad({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [['addons']] })
      queryClient.invalidateQueries({ queryKey: [['alerts']] })
    },
  })
  const busy = retry.isPending || retrying
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={busy}
      title={t(
        'addons.addonCard.resetRetryCounterAndForce',
        'Reset retry counter and force immediate reload',
      )}
      onClick={(event) => {
        event.stopPropagation()
        retry.mutate({ packageName })
      }}
    >
      <RefreshCw className={busy ? 'h-3 w-3 animate-spin' : 'h-3 w-3'} aria-hidden />
      {t('addons.addonCard.retry', 'Retry')}
    </Button>
  )
}

/** One line naming the load failure with a Retry. */
export function AddonLoadError({
  packageName,
  message,
  retrying,
}: {
  readonly packageName: string
  readonly message: string
  readonly retrying: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="pointer-events-auto relative z-10 flex items-center gap-1.5 text-caption text-danger">
      <AlertOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate font-mono">
        {message.length > 0 ? message : t('addons.addonCard.unknownError', 'Unknown error')}
      </span>
      <AddonRetryButton packageName={packageName} retrying={retrying} />
    </div>
  )
}
