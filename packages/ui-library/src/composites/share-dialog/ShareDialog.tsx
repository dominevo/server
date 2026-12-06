/**
 * Who a resource is shared with: the current grants (each revocable) and one picker to add a user.
 * Generic over `ShareResource`, so a device and, later, a notification target use the same dialog.
 *
 * Grant and revoke are one-shot actions on the `sharing` cap, not a draft: sharing takes effect at
 * once (and revoking stops access at once), which is what the confirmation says. The owner is never
 * offered, and a user who already has access is not offered twice.
 */
import type { ShareResource } from '@dominevo/types'
import { Share2, UserMinus } from 'lucide-react'
import { useState, type JSX } from 'react'
import { useUiText } from '../../contexts/ui-text'
import {
  useSharingGrant,
  useSharingListGrants,
  useSharingRevoke,
} from '../../generated/system-hooks'
import { Button, IconButton, Select, Skeleton } from '../../primitives'
import { useConfirm } from '../confirm-dialog'
import { ItemFormDialog } from '../item-form-dialog'

export interface ShareUser {
  readonly id: string
  readonly username: string
}

export interface ShareDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly resource: ShareResource
  /** What the operator calls the resource (a device name). */
  readonly resourceName: string
  /** The people it can be shared with. */
  readonly users: readonly ShareUser[]
  /** The owner has access already and is not offered. */
  readonly ownerUserId?: string | null
}

export function ShareDialog({
  open,
  onClose,
  resource,
  resourceName,
  users,
  ownerUserId = null,
}: ShareDialogProps): JSX.Element | null {
  const t = useUiText()
  const confirm = useConfirm()
  const [picked, setPicked] = useState('')
  const grants = useSharingListGrants({ resource }, { enabled: open })
  // save-discard: sharing is an immediate one-shot action, confirmed in the dialog text
  const grant = useSharingGrant({
    onSuccess: () => {
      setPicked('')
      void grants.refetch()
    },
  })
  const revoke = useSharingRevoke()

  const nameOf = (userId: string): string => users.find((u) => u.id === userId)?.username ?? userId
  const granted = new Set((grants.data ?? []).map((g) => g.userId))
  const candidates = users.filter((u) => u.id !== ownerUserId && !granted.has(u.id))

  const stopSharing = (userId: string): void => {
    const name = nameOf(userId)
    void confirm({
      title: t('uiLibrary.shareDialog.stopTitle', 'Stop sharing with {{name}}?', { name }),
      message: t(
        'uiLibrary.shareDialog.stopMessage',
        '{{name}} loses access to {{resource}} at once.',
        { name, resource: resourceName },
      ),
      confirmLabel: t('uiLibrary.shareDialog.stop', 'Stop sharing'),
      variant: 'danger',
      action: async () => {
        await revoke.mutateAsync({ resource, userId })
        await grants.refetch()
      },
    })
  }

  return (
    <ItemFormDialog
      open={open}
      onClose={onClose}
      icon={Share2}
      title={t('uiLibrary.shareDialog.title', 'Share {{resource}}', { resource: resourceName })}
      testId="share-dialog"
    >
      <p className="text-xs text-foreground-subtle">
        {t(
          'uiLibrary.shareDialog.intro',
          'People you share with can see and use it. The owner and admins always can.',
        )}
      </p>
      {grants.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : (grants.data ?? []).length === 0 ? (
        <p className="text-sm text-foreground-muted">
          {t('uiLibrary.shareDialog.none', 'Not shared with anyone.')}
        </p>
      ) : (
        <ul className="divide-y divide-border-subtle rounded-md border border-border bg-surface">
          {(grants.data ?? []).map((g) => (
            <li key={g.userId} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 truncate text-sm text-foreground">{nameOf(g.userId)}</span>
              <IconButton
                aria-label={t('uiLibrary.shareDialog.stopWith', 'Stop sharing with {{name}}', {
                  name: nameOf(g.userId),
                })}
                icon={UserMinus}
                variant="ghost"
                size="sm"
                onClick={() => stopSharing(g.userId)}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Select
          aria-label={t('uiLibrary.shareDialog.pick', 'Share with')}
          placeholder={t('uiLibrary.shareDialog.pickPlaceholder', 'Pick a person')}
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
          options={candidates.map((u) => ({ value: u.id, label: u.username }))}
          wrapperClassName="relative min-w-0 flex-1"
        />
        <Button
          size="sm"
          disabled={picked === '' || grant.isPending}
          onClick={() => {
            if (picked !== '') grant.mutate({ resource, userId: picked })
          }}
        >
          {t('uiLibrary.shareDialog.share', 'Share')}
        </Button>
      </div>
    </ItemFormDialog>
  )
}
