import {
  type AddonPageProps,
  EmptyState,
  Button,
  PageShell,
  useNetHostsListHosts,
  useNetHostsListKnownHosts,
} from '@dominevo/ui-library'
import { SearchX } from 'lucide-react'
import { type JSX, useCallback, useState } from 'react'
import { useT } from './i18n/index.js'
import { AddHostDialog } from './page/AddHostDialog'
import { HostsHome } from './page/HostsHome'
import { HostView } from './page/HostView'
import { useQueryParam } from './page/lib/use-query-param'
import { VaultDialog, type VaultSection } from './page/VaultDialog'

/**
 * Net tools (planning#966): the hosts on the network and, for each, the files
 * on its shares. Administrators only — the cap methods behind every write are
 * admin-tier. The open host, share and folder live in the URL
 * (`?host=`, `?share=`, `?path=`), so a reload lands where the operator was.
 */
export default function NetToolsPage({ trpc }: AddonPageProps): JSX.Element {
  const { t } = useT()
  const hosts = useNetHostsListHosts({})
  const knownHosts = useNetHostsListKnownHosts({})
  const [hostId, setHostId] = useQueryParam('host')
  const [shareId, setShareId] = useQueryParam('share')
  const [path, setPath] = useQueryParam('path')
  const [adding, setAdding] = useState(false)
  const [vault, setVault] = useState<VaultSection | null>(null)
  const [vaultTick, setVaultTick] = useState(0)

  const refetchHosts = hosts.refetch
  const refetchKnown = knownHosts.refetch
  const reread = useCallback((): void => {
    void refetchHosts()
    void refetchKnown()
  }, [refetchHosts, refetchKnown])

  const openHost = (id: string | null): void => {
    setShareId(null)
    setPath(null)
    setHostId(id, 'push')
  }

  const dialogs = (
    <>
      <AddHostDialog
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(host) => {
          setAdding(false)
          reread()
          openHost(host.id)
        }}
      />
      <VaultDialog
        open={vault !== null}
        section={vault ?? 'known-hosts'}
        onSectionChange={setVault}
        onClose={() => setVault(null)}
        onChanged={() => {
          reread()
          setVaultTick((n) => n + 1)
        }}
      />
    </>
  )

  if (hostId === null || hosts.data === undefined) {
    return (
      <>
        <HostsHome
          hosts={hosts.data}
          knownHosts={knownHosts.data}
          error={hosts.isError ? hosts.error.message : null}
          onRetry={reread}
          onOpenHost={openHost}
          onAddHost={() => setAdding(true)}
          onOpenVault={() => setVault('known-hosts')}
        />
        {dialogs}
      </>
    )
  }

  const host = hosts.data.find((candidate) => candidate.id === hostId)
  if (host === undefined) {
    return (
      <PageShell title={t('page.title')}>
        <EmptyState
          icon={SearchX}
          title={t('host.goneTitle')}
          description={t('host.goneBody')}
          action={
            <Button variant="primary" onClick={() => openHost(null)}>
              {t('host.back')}
            </Button>
          }
        />
      </PageShell>
    )
  }

  return (
    <>
      <HostView
        trpc={trpc}
        host={host}
        knownHosts={knownHosts.data ?? []}
        shareId={shareId}
        path={path ?? ''}
        onNavigate={(nextShare, nextPath) => {
          setShareId(nextShare)
          setPath(nextPath.length > 0 ? nextPath : null)
        }}
        onBack={() => openHost(null)}
        onChanged={reread}
        onOpenVault={() => setVault('known-hosts')}
        reloadKey={vaultTick}
      />
      {dialogs}
    </>
  )
}
