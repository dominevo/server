import type { NetHost } from '@dominevo/types'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  FormField,
  Input,
  Select,
  Switch,
  useClusterNodes,
  useNetHostsAddShare,
  useNetHostsCreateHost,
  useNetHostsListIdentities,
} from '@dominevo/ui-library'
import { NET_HOST_SYSTEMS } from '@dominevo/types'
import { Plus } from 'lucide-react'
import { type JSX, useEffect, useState } from 'react'
import { useT } from '../i18n/index.js'
import { ConnectionTest } from './ConnectionTest'
import { IdentityDialog } from './IdentityDialog'
import { messageOf } from './lib/refusals'
import { type NetHostSystem, parseSystem, systemLabel } from './lib/systems'

export interface AddHostDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly onCreated: (host: NetHost) => void
}

const NO_SIGN_IN = ''

/**
 * A host is created first: where it is, what it is, which node reaches it and
 * which sign-in it uses. The connection test proves what answers.
 */
export function AddHostDialog({ open, onClose, onCreated }: AddHostDialogProps): JSX.Element {
  const { t } = useT()
  const { nodes } = useClusterNodes()
  const identities = useNetHostsListIdentities({}, { enabled: open })
  const createHost = useNetHostsCreateHost()
  const addShare = useNetHostsAddShare()

  const [label, setLabel] = useState('')
  const [address, setAddress] = useState('')
  const [system, setSystem] = useState<NetHostSystem>('other')
  const [reachNodeId, setReachNodeId] = useState('hub')
  const [identityId, setIdentityId] = useState(NO_SIGN_IN)
  const [useSsh, setUseSsh] = useState(true)
  const [useSftp, setUseSftp] = useState(false)
  const [newSignIn, setNewSignIn] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setLabel('')
    setAddress('')
    setSystem('other')
    setReachNodeId('hub')
    setIdentityId(NO_SIGN_IN)
    setUseSsh(true)
    setUseSftp(false)
    setProblem(null)
  }, [open])

  const suggestions = nodes.filter((node) => node.localIps.length > 0)
  const complete = label.trim().length > 0 && address.trim().length > 0
  const saving = createHost.isPending || addShare.isPending

  const submit = async (): Promise<void> => {
    setProblem(null)
    try {
      const host = await createHost.mutateAsync({
        label: label.trim(),
        address: address.trim(),
        system,
        reachNodeId,
        identityId: identityId === NO_SIGN_IN ? null : identityId,
        terminal: { ssh: useSsh },
      })
      if (useSftp) {
        await addShare.mutateAsync({ hostId: host.id, share: { protocol: 'sftp', name: 'files' } })
      }
      onCreated(host)
    } catch (error) {
      setProblem(messageOf(error))
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="form" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>{t('addHost.title')}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {suggestions.length > 0 ? (
            <div className="space-y-1">
              <div className="text-xs text-foreground-muted">{t('addHost.clusterNodes')}</div>
              <div className="flex flex-wrap gap-2">
                {suggestions.map((node) => (
                  <Button
                    key={node.id}
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      setLabel(node.name)
                      setAddress(node.localIps[0] ?? '')
                      setReachNodeId(node.id)
                    }}
                  >
                    {node.name}
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('host.name')} required>
              <Input value={label} onChange={(e) => setLabel(e.target.value)} />
            </FormField>
            <FormField label={t('host.address')} description={t('host.addressHint')} required>
              <Input
                value={address}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setAddress(e.target.value)
                }}
              />
            </FormField>
            <FormField label={t('host.system')}>
              <Select
                value={system}
                options={NET_HOST_SYSTEMS.map((value) => ({ value, label: systemLabel(t, value) }))}
                onChange={(e) => setSystem(parseSystem(e.target.value))}
              />
            </FormField>
            {nodes.length > 1 ? (
              <FormField label={t('host.reachedFrom')} description={t('host.reachedFromHint')}>
                <Select
                  value={reachNodeId}
                  options={nodes.map((node) => ({ value: node.id, label: node.name }))}
                  onChange={(e) => {
                    setReachNodeId(e.target.value)
                  }}
                />
              </FormField>
            ) : null}
          </div>
          <FormField label={t('host.signIn')} description={t('host.signInHint')}>
            <div className="flex gap-2">
              <Select
                value={identityId}
                options={[
                  { value: NO_SIGN_IN, label: t('host.noSignIn') },
                  ...(identities.data ?? []).map((identity) => ({
                    value: identity.id,
                    label: `${identity.label} (${identity.username})`,
                  })),
                ]}
                onChange={(e) => setIdentityId(e.target.value)}
              />
              <Button variant="secondary" className="shrink-0" onClick={() => setNewSignIn(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('identity.add')}
              </Button>
            </div>
          </FormField>
          <ConnectionTest
            target={{
              address: address.trim(),
              port: 22,
              reachNodeId,
              identityId: identityId === NO_SIGN_IN ? null : identityId,
            }}
          />
          <div className="space-y-2 rounded-md border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-foreground">{t('addHost.terminal')}</span>
              <Switch
                checked={useSsh}
                onCheckedChange={setUseSsh}
                aria-label={t('addHost.terminal')}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-foreground">{t('addHost.sftpShare')}</span>
              <Switch
                checked={useSftp}
                onCheckedChange={setUseSftp}
                aria-label={t('addHost.sftpShare')}
              />
            </div>
            <p className="text-xs text-foreground-muted">{t('addHost.laterNote')}</p>
          </div>
          {problem !== null ? <ErrorBox message={problem} /> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={!complete || saving} onClick={() => void submit()}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
      <IdentityDialog
        open={newSignIn}
        onClose={() => setNewSignIn(false)}
        onSaved={(identity) => {
          setNewSignIn(false)
          void identities.refetch().then(() => setIdentityId(identity.id))
        }}
      />
    </Dialog>
  )
}
