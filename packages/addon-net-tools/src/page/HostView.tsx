import type { NetHost, NetKnownHost } from '@dominevo/types'
import {
  type AddonPageProps,
  Button,
  KebabMenu,
  PageShell,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useClusterNodes,
  useConfirm,
  useNetHostsRemoveHost,
} from '@dominevo/ui-library'
import { Activity, ArrowLeft, Folder, KeyRound, Pencil, SquareTerminal, Trash2 } from 'lucide-react'
import { type JSX, useState } from 'react'
import { useT } from '../i18n/index.js'
import { FilesPanel } from './FilesPanel'
import { HostKeyDialog } from './HostKeyDialog'
import { HostSettingsDialog } from './HostSettingsDialog'
import { systemLabel } from './lib/systems'

export interface HostViewProps {
  readonly trpc: AddonPageProps['trpc']
  readonly host: NetHost
  readonly knownHosts: readonly NetKnownHost[]
  readonly shareId: string | null
  readonly path: string
  readonly onNavigate: (shareId: string, path: string) => void
  readonly onBack: () => void
  /** Hosts or pins changed on the hub: the page reads them again. */
  readonly onChanged: () => void
  readonly onOpenVault: () => void
  /** Bumped by the page when the vault changed a pin. */
  readonly reloadKey: number
}

/** `undefined` = closed; otherwise the port whose key is asked (`null` = the host's SSH port). */
type KeyPrompt = { readonly port: number | null } | undefined

/**
 * One host: Files today; Terminal and Tools are announced and disabled until
 * they exist. The tab strip is a capsule at the bottom on a phone.
 */
export function HostView({
  trpc,
  host,
  knownHosts,
  shareId,
  path,
  onNavigate,
  onBack,
  onChanged,
  onOpenVault,
  reloadKey,
}: HostViewProps): JSX.Element {
  const { t } = useT()
  const { nodes } = useClusterNodes()
  const confirm = useConfirm()
  const removeHost = useNetHostsRemoveHost()
  const [editing, setEditing] = useState(false)
  const [keyPrompt, setKeyPrompt] = useState<KeyPrompt>(undefined)
  const [trustedTick, setTrustedTick] = useState(0)

  const pinned =
    knownHosts.find((known) => known.hostId === host.id && known.port === host.terminal.port) ??
    null
  const reachName = nodes.find((node) => node.id === host.reachNodeId)?.name ?? host.reachNodeId

  return (
    <PageShell
      title={host.label}
      subtitle={t('host.subtitle', {
        system: systemLabel(t, host.system),
        address: host.address,
        node: reachName,
      })}
      actions={
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            {t('host.back')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {t('host.edit')}
          </Button>
          <KebabMenu
            title={t('home.more')}
            items={[
              { id: 'vault', label: t('vault.title'), icon: KeyRound, onClick: onOpenVault },
              {
                id: 'delete',
                label: t('host.delete'),
                icon: Trash2,
                danger: true,
                onClick: () => {
                  void confirm({
                    title: t('host.deleteTitle', { host: host.label }),
                    message: t('host.deleteMessage'),
                    confirmLabel: t('host.delete'),
                    variant: 'danger',
                    action: async () => {
                      await removeHost.mutateAsync({ hostId: host.id })
                      onChanged()
                      onBack()
                    },
                  })
                },
              },
            ]}
          />
        </div>
      }
    >
      <Tabs value="files" onValueChange={() => undefined}>
        <TabsList className="max-sm:fixed max-sm:inset-x-0 max-sm:bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] max-sm:z-30 max-sm:mx-auto max-sm:w-fit max-sm:rounded-full max-sm:border max-sm:border-border max-sm:bg-background-elevated max-sm:px-2 max-sm:shadow-lg">
          <TabsTrigger value="files">
            <Folder className="h-4 w-4" aria-hidden="true" />
            {t('tabs.files')}
          </TabsTrigger>
          <TabsTrigger
            value="terminal"
            disabled
            title={t('tabs.later')}
            className="disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SquareTerminal className="h-4 w-4" aria-hidden="true" />
            {t('tabs.terminal')}
          </TabsTrigger>
          <TabsTrigger
            value="tools"
            disabled
            title={t('tabs.later')}
            className="disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Activity className="h-4 w-4" aria-hidden="true" />
            {t('tabs.tools')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="files" className="max-sm:pb-20">
          <FilesPanel
            trpc={trpc}
            host={host}
            shareId={shareId}
            path={path}
            onNavigate={onNavigate}
            onConfirmKey={(port) => setKeyPrompt({ port: port ?? null })}
            onOpenVault={onOpenVault}
            onAddShare={() => setEditing(true)}
            reloadKey={reloadKey + trustedTick}
          />
        </TabsContent>
      </Tabs>

      <HostSettingsDialog
        host={host}
        pinned={pinned}
        open={editing}
        onClose={() => setEditing(false)}
        onChanged={onChanged}
        onCheckKey={() => setKeyPrompt({ port: null })}
        onOpenVault={onOpenVault}
      />
      <HostKeyDialog
        host={host}
        port={keyPrompt?.port ?? undefined}
        open={keyPrompt !== undefined}
        onClose={() => setKeyPrompt(undefined)}
        onTrusted={() => {
          setKeyPrompt(undefined)
          setTrustedTick((n) => n + 1)
          onChanged()
        }}
        onOpenVault={() => {
          setKeyPrompt(undefined)
          onOpenVault()
        }}
      />
    </PageShell>
  )
}
