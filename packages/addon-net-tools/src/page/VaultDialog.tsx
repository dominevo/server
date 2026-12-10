import type { NetIdentity, NetKnownHost } from '@dominevo/types'
import {
  Badge,
  Button,
  type DataColumn,
  DataTable,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  IconButton,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useNetHostsForgetHostKey,
  useNetHostsListIdentities,
  useNetHostsListKnownHosts,
  useNetHostsRemoveIdentity,
} from '@dominevo/ui-library'
import { Plus, Trash2 } from 'lucide-react'
import { type JSX, useMemo, useState } from 'react'
import { useT } from '../i18n/index.js'
import { IdentityDialog } from './IdentityDialog'
import { formatWhen, shortFingerprint } from './lib/format'
import { RefusedError } from './lib/refusals'

export type VaultSection = 'known-hosts' | 'sign-ins'

export interface VaultDialogProps {
  readonly open: boolean
  readonly section: VaultSection
  readonly onSectionChange: (section: VaultSection) => void
  readonly onClose: () => void
  /** A pin was forgotten or a sign-in changed: host lists read both. */
  readonly onChanged: () => void
}

/**
 * What every host shares: the confirmed host keys and the saved sign-ins. A
 * secret can be replaced or removed here, never read back. Forgetting a key is
 * the only way past a changed-key stop.
 */
export function VaultDialog({
  open,
  section,
  onSectionChange,
  onClose,
  onChanged,
}: VaultDialogProps): JSX.Element {
  const { t, lang } = useT()
  const knownHosts = useNetHostsListKnownHosts({}, { enabled: open })
  const identities = useNetHostsListIdentities({}, { enabled: open })
  const forget = useNetHostsForgetHostKey()
  const removeIdentity = useNetHostsRemoveIdentity()
  const [adding, setAdding] = useState(false)

  const knownColumns = useMemo<readonly DataColumn<NetKnownHost>[]>(
    () => [
      {
        key: 'address',
        mobile: 'primary',
        header: t('vault.address'),
        sortValue: (row) => row.address,
        render: (row) => (
          <span className="font-mono text-xs">
            {row.address}:{row.port}
          </span>
        ),
      },
      {
        key: 'key',
        mobile: 'detail',
        header: t('vault.key'),
        notSortableReason: t('vault.keyNotSortable'),
        render: (row) => (
          <span className="font-mono text-xs text-foreground-muted">
            {row.hostKey.keyType} · {shortFingerprint(row.hostKey.sha256)}
          </span>
        ),
      },
      {
        key: 'pinnedAt',
        mobile: 'hidden',
        header: t('vault.confirmed'),
        align: 'right',
        nowrap: true,
        sortValue: (row) => row.pinnedAt,
        render: (row) => formatWhen(row.pinnedAt, lang),
      },
      {
        key: 'actions',
        mobile: 'keep',
        align: 'right',
        width: '3rem',
        notSortableReason: t('common.actions'),
        render: (row, _index, table) => (
          <IconButton
            icon={Trash2}
            variant="ghost"
            size="sm"
            aria-label={t('vault.forget')}
            onClick={() =>
              void table.destructive(row, {
                title: t('vault.forgetTitle'),
                message: t('vault.forgetMessage', {
                  address: `${row.address}:${String(row.port)}`,
                }),
                confirmLabel: t('vault.forget'),
                run: async () => {
                  await forget.mutateAsync({ hostId: row.hostId, port: row.port })
                  await knownHosts.refetch()
                  onChanged()
                },
              })
            }
          />
        ),
      },
    ],
    [t, lang, forget, knownHosts, onChanged],
  )

  const identityColumns = useMemo<readonly DataColumn<NetIdentity>[]>(
    () => [
      {
        key: 'label',
        mobile: 'primary',
        header: t('identity.label'),
        sortValue: (row) => row.label,
        render: (row) => row.label,
      },
      {
        key: 'username',
        mobile: 'detail',
        header: t('identity.username'),
        sortValue: (row) => row.username,
        render: (row) => <span className="font-mono text-xs">{row.username}</span>,
      },
      {
        key: 'method',
        mobile: 'hidden',
        header: t('identity.method'),
        sortValue: (row) => row.method,
        render: (row) => (
          <Badge variant="default">
            {row.method === 'key' ? t('identity.methodKey') : t('identity.methodPassword')}
          </Badge>
        ),
      },
      {
        key: 'actions',
        mobile: 'keep',
        align: 'right',
        width: '3rem',
        notSortableReason: t('common.actions'),
        render: (row, _index, table) => (
          <IconButton
            icon={Trash2}
            variant="ghost"
            size="sm"
            aria-label={t('vault.removeSignIn')}
            onClick={() =>
              void table.destructive(row, {
                title: t('vault.removeSignInTitle'),
                message: t('vault.removeSignInMessage', { label: row.label }),
                confirmLabel: t('common.remove'),
                run: async () => {
                  const result = await removeIdentity.mutateAsync({ identityId: row.id })
                  if (result.kind === 'in-use') {
                    throw new RefusedError(t('vault.signInInUse', { count: result.hostIds.length }))
                  }
                  await identities.refetch()
                  onChanged()
                },
              })
            }
          />
        ),
      },
    ],
    [t, removeIdentity, identities, onChanged],
  )

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>{t('vault.title')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <p className="text-xs text-foreground-muted">{t('vault.note')}</p>
          <Tabs
            value={section}
            onValueChange={(next) =>
              onSectionChange(next === 'sign-ins' ? 'sign-ins' : 'known-hosts')
            }
          >
            <TabsList>
              <TabsTrigger value="known-hosts">{t('vault.knownHosts')}</TabsTrigger>
              <TabsTrigger value="sign-ins">{t('vault.signIns')}</TabsTrigger>
            </TabsList>
            <TabsContent value="known-hosts">
              {knownHosts.isError ? (
                <ErrorBox
                  message={knownHosts.error.message}
                  onRetry={() => void knownHosts.refetch()}
                />
              ) : knownHosts.data === undefined ? (
                <Skeleton className="h-24 w-full" />
              ) : (
                <DataTable
                  columns={knownColumns}
                  rows={knownHosts.data}
                  rowKey={(row) => `${row.hostId}:${String(row.port)}`}
                  emptyMessage={t('vault.noKnownHosts')}
                  defaultSort={{ columnKey: 'address', dir: 'asc' }}
                />
              )}
            </TabsContent>
            <TabsContent value="sign-ins" className="space-y-3">
              <div className="flex justify-end">
                <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t('identity.add')}
                </Button>
              </div>
              {identities.isError ? (
                <ErrorBox
                  message={identities.error.message}
                  onRetry={() => void identities.refetch()}
                />
              ) : identities.data === undefined ? (
                <Skeleton className="h-24 w-full" />
              ) : (
                <DataTable
                  columns={identityColumns}
                  rows={identities.data}
                  rowKey={(row) => row.id}
                  emptyMessage={t('vault.noSignIns')}
                  defaultSort={{ columnKey: 'label', dir: 'asc' }}
                />
              )}
            </TabsContent>
          </Tabs>
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
      <IdentityDialog
        open={adding}
        onClose={() => setAdding(false)}
        onSaved={() => {
          setAdding(false)
          void identities.refetch()
          onChanged()
        }}
      />
    </Dialog>
  )
}
