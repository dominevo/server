import { NET_HOST_SYSTEMS, type NetHost, type NetKnownHost } from '@dominevo/types'
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorBox,
  FormField,
  IconButton,
  Input,
  Select,
  Switch,
  useClusterNodes,
  useConfirm,
  useNetHostsAddShare,
  useNetHostsListIdentities,
  useNetHostsRemoveShare,
  useNetHostsUpdateHost,
  usePrompt,
} from '@dominevo/ui-library'
import { Folder, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { type JSX, useEffect, useMemo, useState } from 'react'
import { useT } from '../i18n/index.js'
import { ConnectionTest } from './ConnectionTest'
import { IdentityDialog } from './IdentityDialog'
import { shortFingerprint } from './lib/format'
import { messageOf } from './lib/refusals'
import { type NetHostSystem, parseSystem, systemLabel } from './lib/systems'

export interface HostSettingsDialogProps {
  readonly host: NetHost
  readonly pinned: NetKnownHost | null
  readonly open: boolean
  readonly onClose: () => void
  /** The host or its shares changed on the hub. */
  readonly onChanged: () => void
  readonly onCheckKey: () => void
  readonly onOpenVault: () => void
}

interface HostDraft {
  readonly label: string
  readonly address: string
  readonly system: NetHostSystem
  readonly group: string
  readonly tags: string
  readonly reachNodeId: string
  readonly identityId: string
  readonly ssh: boolean
  readonly port: string
}

const NO_SIGN_IN = ''

function draftOf(host: NetHost): HostDraft {
  return {
    label: host.label,
    address: host.address,
    system: host.system,
    group: host.group ?? '',
    tags: host.tags.join(', '),
    reachNodeId: host.reachNodeId,
    identityId: host.identityId ?? NO_SIGN_IN,
    ssh: host.terminal.ssh,
    port: String(host.terminal.port),
  }
}

function portOf(text: string): number | null {
  const value = Number(text)
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null
}

/**
 * One draft, one Save (Discard restores the hub's state). Shares are added and
 * removed as their own one-shot actions. Changing the address or the SSH port
 * forgets the confirmed key: the next connection asks again.
 */
export function HostSettingsDialog({
  host,
  pinned,
  open,
  onClose,
  onChanged,
  onCheckKey,
  onOpenVault,
}: HostSettingsDialogProps): JSX.Element {
  const { t } = useT()
  const { nodes } = useClusterNodes()
  const confirm = useConfirm()
  const prompt = usePrompt()
  const identities = useNetHostsListIdentities({}, { enabled: open })
  const updateHost = useNetHostsUpdateHost()
  const addShare = useNetHostsAddShare()
  const removeShare = useNetHostsRemoveShare()
  const initial = useMemo(() => draftOf(host), [host])
  const [draft, setDraft] = useState<HostDraft>(initial)
  const [newSignIn, setNewSignIn] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setDraft(initial)
      setProblem(null)
    }
  }, [open, initial])

  const patch = (change: Partial<HostDraft>): void => setDraft((d) => ({ ...d, ...change }))
  const port = portOf(draft.port)
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const valid = draft.label.trim().length > 0 && draft.address.trim().length > 0 && port !== null
  const dropsKey =
    pinned !== null &&
    (draft.address.trim() !== host.address || (port !== null && port !== host.terminal.port))

  const save = (): void => {
    if (port === null) return
    setProblem(null)
    updateHost
      .mutateAsync({
        hostId: host.id,
        host: {
          label: draft.label.trim(),
          address: draft.address.trim(),
          system: draft.system,
          group: draft.group.trim().length > 0 ? draft.group.trim() : null,
          tags: draft.tags
            .split(',')
            .map((tag) => tag.trim())
            .filter((tag) => tag.length > 0),
          reachNodeId: draft.reachNodeId,
          macAddress: host.macAddress,
          identityId: draft.identityId === NO_SIGN_IN ? null : draft.identityId,
          managedIntegrationId: host.managedIntegrationId,
          terminal: { ...host.terminal, ssh: draft.ssh, port },
        },
      })
      .then(() => {
        onChanged()
        onClose()
      })
      .catch((error: unknown) => setProblem(messageOf(error)))
  }

  const newShare = (): void => {
    void prompt({
      title: t('share.addTitle', { host: host.label }),
      message: t('share.addMessage'),
      label: t('share.name'),
      placeholder: t('share.namePlaceholder'),
      confirmLabel: t('share.add'),
      validate: (value) => (value.trim().length > 0 ? null : t('share.nameRequired')),
    }).then((name) => {
      if (name === null) return
      setProblem(null)
      addShare
        .mutateAsync({ hostId: host.id, share: { protocol: 'sftp', name: name.trim() } })
        .then(onChanged)
        .catch((error: unknown) => setProblem(messageOf(error)))
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <DialogTitle>{t('settings.title', { host: host.label })}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-6">
          <section className="space-y-3" aria-labelledby="nt-settings-general">
            <h3 id="nt-settings-general" className="text-sm font-semibold text-foreground">
              {t('settings.general')}
            </h3>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label={t('host.name')} required>
                <Input value={draft.label} onChange={(e) => patch({ label: e.target.value })} />
              </FormField>
              <FormField label={t('host.address')} required>
                <Input
                  value={draft.address}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => patch({ address: e.target.value })}
                />
              </FormField>
              <FormField label={t('host.system')}>
                <Select
                  value={draft.system}
                  options={NET_HOST_SYSTEMS.map((value) => ({
                    value,
                    label: systemLabel(t, value),
                  }))}
                  onChange={(e) => patch({ system: parseSystem(e.target.value) })}
                />
              </FormField>
              {nodes.length > 1 ? (
                <FormField label={t('host.reachedFrom')} description={t('host.reachedFromHint')}>
                  <Select
                    value={draft.reachNodeId}
                    options={nodes.map((node) => ({ value: node.id, label: node.name }))}
                    onChange={(e) => patch({ reachNodeId: e.target.value })}
                  />
                </FormField>
              ) : null}
              <FormField label={t('host.group')}>
                <Input value={draft.group} onChange={(e) => patch({ group: e.target.value })} />
              </FormField>
              <FormField label={t('host.tags')} description={t('host.tagsHint')}>
                <Input value={draft.tags} onChange={(e) => patch({ tags: e.target.value })} />
              </FormField>
            </div>
          </section>

          <section className="space-y-3" aria-labelledby="nt-settings-signin">
            <h3 id="nt-settings-signin" className="text-sm font-semibold text-foreground">
              {t('settings.connection')}
            </h3>
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label={t('host.signIn')} description={t('host.signInHint')}>
                <div className="flex gap-2">
                  <Select
                    value={draft.identityId}
                    options={[
                      { value: NO_SIGN_IN, label: t('host.noSignIn') },
                      ...(identities.data ?? []).map((identity) => ({
                        value: identity.id,
                        label: `${identity.label} (${identity.username})`,
                      })),
                    ]}
                    onChange={(e) => patch({ identityId: e.target.value })}
                  />
                  <IconButton
                    icon={Plus}
                    variant="secondary"
                    aria-label={t('identity.add')}
                    onClick={() => setNewSignIn(true)}
                  />
                </div>
              </FormField>
              <FormField
                label={t('host.sshPort')}
                error={port === null ? t('host.badPort') : undefined}
              >
                <Input
                  value={draft.port}
                  inputMode="numeric"
                  onChange={(e) => patch({ port: e.target.value })}
                />
              </FormField>
              <div className="flex items-center justify-between gap-3 md:col-span-2">
                <span className="text-sm text-foreground">{t('host.useSsh')}</span>
                <Switch
                  checked={draft.ssh}
                  onCheckedChange={(ssh) => patch({ ssh })}
                  aria-label={t('host.useSsh')}
                />
              </div>
              <div className="md:col-span-2">
                <ConnectionTest
                  target={{
                    address: draft.address.trim(),
                    port: port ?? host.terminal.port,
                    reachNodeId: draft.reachNodeId,
                    identityId: draft.identityId === NO_SIGN_IN ? null : draft.identityId,
                    hostId: host.id,
                  }}
                />
              </div>
            </div>
            {dropsKey ? <ErrorBox variant="warning" message={t('settings.dropsKey')} /> : null}
          </section>

          <section className="space-y-3" aria-labelledby="nt-settings-key">
            <h3 id="nt-settings-key" className="text-sm font-semibold text-foreground">
              {t('home.hostKey')}
            </h3>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3">
              {pinned === null ? (
                <Badge variant="warning">{t('home.keyNotConfirmed')}</Badge>
              ) : (
                <span className="flex min-w-0 items-center gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                  <span className="truncate font-mono text-xs text-foreground-muted">
                    {pinned.hostKey.keyType} · {shortFingerprint(pinned.hostKey.sha256)}
                  </span>
                </span>
              )}
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={onCheckKey}>
                  {pinned === null ? t('files.checkKey') : t('settings.reverify')}
                </Button>
                <Button variant="ghost" size="sm" onClick={onOpenVault}>
                  {t('vault.knownHosts')}
                </Button>
              </div>
            </div>
            <p className="text-xs text-foreground-muted">{t('settings.keyNote')}</p>
          </section>

          <section className="space-y-3" aria-labelledby="nt-settings-shares">
            <div className="flex items-center justify-between gap-2">
              <h3 id="nt-settings-shares" className="text-sm font-semibold text-foreground">
                {t('settings.shares')}
              </h3>
              <Button variant="secondary" size="sm" onClick={newShare}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('share.add')}
              </Button>
            </div>
            {host.shares.length === 0 ? (
              <p className="text-sm text-foreground-muted">{t('settings.noShares')}</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {host.shares.map((share) => (
                  <li key={share.id} className="flex items-center gap-3 px-3 py-2">
                    <Folder
                      className="h-4 w-4 shrink-0 text-foreground-subtle"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                      {share.label ?? share.name}
                    </span>
                    <Badge variant="default">{share.protocol.toUpperCase()}</Badge>
                    {share.readOnly ? <Badge variant="default">{t('share.readOnly')}</Badge> : null}
                    <IconButton
                      icon={Trash2}
                      variant="ghost"
                      size="sm"
                      aria-label={t('share.remove', { name: share.label ?? share.name })}
                      onClick={() =>
                        void confirm({
                          title: t('share.removeTitle', { name: share.label ?? share.name }),
                          message: t('share.removeMessage', { host: host.label }),
                          confirmLabel: t('common.remove'),
                          variant: 'danger',
                          action: async () => {
                            await removeShare.mutateAsync({ hostId: host.id, shareId: share.id })
                            onChanged()
                          },
                        })
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
          {problem !== null ? <ErrorBox message={problem} /> : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" disabled={!dirty} onClick={() => setDraft(initial)}>
            {t('common.discard')}
          </Button>
          <Button
            variant="primary"
            disabled={!dirty || !valid || updateHost.isPending}
            onClick={save}
          >
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
      <IdentityDialog
        open={newSignIn}
        onClose={() => setNewSignIn(false)}
        onSaved={(identity) => {
          setNewSignIn(false)
          void identities.refetch().then(() => patch({ identityId: identity.id }))
        }}
      />
    </Dialog>
  )
}
