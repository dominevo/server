/**
 * The owner of a device (admin only): who owns it, and with whom it is shared.
 *
 * An owned device is visible only to its owner, admins and the people it is shared with, whatever
 * their scopes say; a device without an owner keeps today's rules. The owner is a draft written
 * once on Save (`deviceManager.setOwner`), Discard restores the stored owner. Sharing is the
 * generic `ShareDialog`, offered only once there is an owner to share on behalf of.
 */
import {
  Button,
  FormSaveBar,
  Select,
  ShareDialog,
  useDeviceManagerSetOwner,
  useUserManagementListUsers,
} from '@dominevo/ui-library'
import { useQueryClient } from '@tanstack/react-query'
import { Share2 } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/auth-context'
import { usePageSaveSection } from '../settings/page-save'

export interface DeviceOwnerCardProps {
  readonly deviceId: number
  readonly deviceName: string
  /** The stored owner; `null` for a device nobody owns. */
  readonly ownerUserId: string | null
}

const NO_OWNER = ''

export function DeviceOwnerCard({
  deviceId,
  deviceName,
  ownerUserId,
}: DeviceOwnerCardProps): ReactElement | null {
  const { t } = useTranslation()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const users = useUserManagementListUsers()
  const [draft, setDraft] = useState<string | null>(null)
  const [sharing, setSharing] = useState(false)
  const setOwner = useDeviceManagerSetOwner({
    onSuccess: () => {
      setDraft(null)
      void queryClient.invalidateQueries({ queryKey: [['deviceManager']] })
    },
  })
  const stored = ownerUserId ?? NO_OWNER
  const shown = draft ?? stored
  const dirty = draft !== null && draft !== stored
  // On the Customize tab the page's one bar saves the owner; on its own the card draws its bar.
  const hosted = usePageSaveSection('owner', {
    label: t('device.owner.title', 'Owner'),
    pendingCount: dirty ? 1 : 0,
    save: async () => {
      await setOwner.mutateAsync({ deviceId, userId: shown === NO_OWNER ? null : shown })
    },
    discard: () => setDraft(null),
  })
  if (user?.isAdmin !== true) return null
  const people = users.data ?? []

  return (
    <div
      className="rounded-lg border border-border bg-surface overflow-hidden"
      data-testid="device-owner-card"
    >
      <div className="border-b border-border px-4 py-2">
        <h2 className="text-xs font-semibold text-foreground uppercase tracking-wider">
          {t('device.owner.title', 'Owner')}
        </h2>
      </div>
      <div className="space-y-3 px-4 py-3">
        <div className="flex items-center gap-2">
          <Select
            aria-label={t('device.owner.pick', 'Owner')}
            value={shown}
            onChange={(e) => setDraft(e.target.value)}
            options={[
              { value: NO_OWNER, label: t('device.owner.none', 'No owner') },
              ...people.map((u) => ({ value: u.id, label: u.username })),
            ]}
            wrapperClassName="relative min-w-0 flex-1"
          />
          {ownerUserId !== null && (
            <Button size="sm" variant="secondary" onClick={() => setSharing(true)}>
              <Share2 className="h-3.5 w-3.5" />
              {t('device.owner.share', 'Share')}
            </Button>
          )}
        </div>
        <p className="text-caption leading-relaxed text-foreground-subtle">
          {t(
            'device.owner.help',
            'An owned device is visible only to its owner, the people it is shared with and admins. Without an owner it follows each user’s access as before.',
          )}
        </p>
        {setOwner.error !== null && (
          <p className="text-caption text-danger">{setOwner.error.message}</p>
        )}
        {!hosted && (
          <FormSaveBar
            pendingCount={dirty ? 1 : 0}
            saving={setOwner.isPending}
            onSave={() => setOwner.mutate({ deviceId, userId: shown === NO_OWNER ? null : shown })}
            onDiscard={() => setDraft(null)}
          />
        )}
      </div>
      {ownerUserId !== null && (
        <ShareDialog
          open={sharing}
          onClose={() => setSharing(false)}
          resource={{ kind: 'device', id: String(deviceId) }}
          resourceName={deviceName}
          users={people}
          ownerUserId={ownerUserId}
        />
      )}
    </div>
  )
}
