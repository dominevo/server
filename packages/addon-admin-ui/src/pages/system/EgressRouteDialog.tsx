/**
 * Add / edit one egress route. The kind decides the fields; secrets (a WireGuard private key, a
 * proxy password) are write-only: the field starts empty, says "set" when the hub holds one, and a
 * value is sent only when the operator types it. Save writes once (`upsertRoute`).
 */
import { EgressRouteKindSchema, EGRESS_ROUTE_KINDS } from '@dominevo/types'
import type { EgressRouteKind } from '@dominevo/types'
import {
  Badge,
  Button,
  FormField,
  Input,
  ItemFormDialog,
  NodePicker,
  PasswordInput,
  Select,
  Textarea,
  useEgressRoutesUpsertRoute,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation } from '@tanstack/react-query'
import { Loader2, Route, Wand2 } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  applyWireguardConf,
  inputOfDraft,
  parseWireguardConf,
  type DraftProblem,
  type RouteDraft,
} from './egress-route-model'

export interface EgressRouteDialogProps {
  readonly draft: RouteDraft
  /** Which secrets the hub already holds (an edit); none for a new route. */
  readonly secretsSet: {
    readonly privateKey: boolean
    readonly password: boolean
  }
  readonly onClose: () => void
  readonly onSaved: () => void
}

function kindFromText(text: string): EgressRouteKind | null {
  const parsed = EgressRouteKindSchema.safeParse(text)
  return parsed.success ? parsed.data : null
}

export function EgressRouteDialog({
  draft: initial,
  secretsSet,
  onClose,
  onSaved,
}: EgressRouteDialogProps): ReactElement {
  const { t } = useTranslation()
  const system = useSystem()
  const [draft, setDraft] = useState<RouteDraft>(initial)
  const [problem, setProblem] = useState<DraftProblem | null>(null)
  const [confText, setConfText] = useState('')
  const [confError, setConfError] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const patch = (next: Partial<RouteDraft>): void => setDraft((d) => ({ ...d, ...next }))

  const upsert = useEgressRoutesUpsertRoute({ onSuccess: onSaved })
  const nord = useMutation({
    mutationFn: () =>
      system.trpcClient.egressRoutes.resolveNordPreset.query({
        ...(draft.nordCountry.trim() === '' ? {} : { country: draft.nordCountry.trim() }),
        ...(draft.nordServer.trim() === '' ? {} : { server: draft.nordServer.trim() }),
      }),
    onSuccess: (preset) => patch({ wgEndpoint: preset.endpoint, wgPublicKey: preset.publicKey }),
  })

  const kindLabel = (kind: EgressRouteKind): string => {
    switch (kind) {
      case 'direct':
        return t('system.egressRoutes.kindDirect', 'Direct (this node)')
      case 'home':
        return t('system.egressRoutes.kindHome', 'Home line')
      case 'proxy':
        return t('system.egressRoutes.kindProxy', 'Proxy')
      case 'vpn-wireguard':
        return t('system.egressRoutes.kindWireguard', 'WireGuard VPN')
    }
  }

  const problemText = (p: DraftProblem): string => {
    switch (p) {
      case 'name':
        return t('system.egressRoutes.problemName', 'Give the route a name.')
      case 'node':
        return t('system.egressRoutes.problemNode', 'Pick the node that runs this route.')
      case 'host':
        return t('system.egressRoutes.problemHost', 'Enter the proxy host.')
      case 'port':
        return t('system.egressRoutes.problemPort', 'Enter a port between 1 and 65535.')
      case 'wireguard':
        return t(
          'system.egressRoutes.problemWireguard',
          'Address, endpoint, public key and MTU are required.',
        )
    }
  }

  const save = (): void => {
    const result = inputOfDraft(draft)
    if (!result.ok) {
      setProblem(result.problem)
      return
    }
    setProblem(null)
    upsert.mutate(result.input)
  }

  const importConf = (): void => {
    const conf = parseWireguardConf(confText)
    setConfError(conf === null)
    if (conf === null) return
    setDraft((d) => applyWireguardConf(d, conf))
    setConfText('')
  }

  const secretPlaceholder = (isSet: boolean): string =>
    isSet
      ? t('system.egressRoutes.secretSetKeep', 'Set — leave empty to keep it')
      : t('system.egressRoutes.secretNotSet', 'Not set')

  const secretHint = (isSet: boolean): ReactElement | null =>
    isSet ? <Badge variant="success">{t('system.egressRoutes.secretSet', 'set')}</Badge> : null

  const error = problem !== null ? problemText(problem) : (upsert.error?.message ?? null)

  return (
    <ItemFormDialog
      open
      onClose={onClose}
      title={
        draft.id === null
          ? t('system.egressRoutes.addTitle', 'Add egress route')
          : t('system.egressRoutes.editTitle', 'Edit egress route')
      }
      icon={Route}
      width="md"
      testId="egress-route-dialog"
      error={error}
      footer={
        <Button type="button" onClick={save} disabled={upsert.isPending}>
          {upsert.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {t('common.save', 'Save')}
        </Button>
      }
    >
      <div className="space-y-3">
        <FormField label={t('system.egressRoutes.name', 'Name')} required>
          <Input value={draft.name} onChange={(e) => patch({ name: e.target.value })} autoFocus />
        </FormField>
        <FormField
          label={t('system.egressRoutes.kind', 'Kind')}
          required
          description={t(
            'system.egressRoutes.kindHelp',
            'A route is reached through a local front on its node; it refuses traffic until the route is ready.',
          )}
        >
          <Select
            value={draft.kind}
            disabled={draft.id !== null}
            onChange={(e) => {
              const kind = kindFromText(e.target.value)
              if (kind !== null) patch({ kind })
            }}
            options={EGRESS_ROUTE_KINDS.map((k) => ({
              value: k,
              label: kindLabel(k),
            }))}
          />
        </FormField>
        <NodePicker
          alwaysShow
          label={t('system.egressRoutes.node', 'Runs on node')}
          selectedNodeId={draft.nodeId}
          onSelect={(nodeId) => patch({ nodeId })}
        />

        {draft.kind === 'proxy' && (
          <>
            <FormField label={t('system.egressRoutes.protocol', 'Protocol')}>
              <Select
                value={draft.proxyScheme}
                onChange={(e) =>
                  patch({
                    proxyScheme: e.target.value === 'http' ? 'http' : 'socks5',
                  })
                }
                options={[
                  { value: 'socks5', label: 'SOCKS5' },
                  { value: 'http', label: 'HTTP' },
                ]}
              />
            </FormField>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_8rem]">
              <FormField label={t('system.egressRoutes.host', 'Host')} required>
                <Input
                  value={draft.proxyHost}
                  onChange={(e) => patch({ proxyHost: e.target.value })}
                  placeholder="proxy.example.com"
                />
              </FormField>
              <FormField label={t('system.egressRoutes.port', 'Port')} required>
                <Input
                  inputMode="numeric"
                  value={draft.proxyPort}
                  onChange={(e) => patch({ proxyPort: e.target.value })}
                  placeholder="1080"
                />
              </FormField>
            </div>
            <FormField label={t('system.egressRoutes.username', 'Username')}>
              <Input
                value={draft.proxyUsername}
                onChange={(e) => patch({ proxyUsername: e.target.value })}
                autoComplete="off"
              />
            </FormField>
            <FormField
              label={t('system.egressRoutes.password', 'Password')}
              description={t(
                'system.egressRoutes.secretWriteOnly',
                'Stored in the keychain; it is never shown again.',
              )}
            >
              <div className="flex items-center gap-2">
                <PasswordInput
                  value={draft.proxyPassword}
                  onValueChange={(proxyPassword) => patch({ proxyPassword })}
                  shown={showPassword}
                  onToggleShown={() => setShowPassword((s) => !s)}
                  placeholder={secretPlaceholder(secretsSet.password)}
                  autoComplete="new-password"
                />
                {secretHint(secretsSet.password)}
              </div>
            </FormField>
          </>
        )}

        {draft.kind === 'vpn-wireguard' && (
          <>
            <FormField
              label={t('system.egressRoutes.importConf', 'Import a WireGuard config')}
              description={t(
                'system.egressRoutes.importConfHelp',
                'Paste a wg-quick config to fill the fields below. Nothing is saved until you press Save.',
              )}
              error={
                confError
                  ? t('system.egressRoutes.importConfBad', 'That is not a WireGuard config.')
                  : undefined
              }
            >
              <div className="space-y-2">
                <Textarea
                  rows={4}
                  value={confText}
                  onChange={(e) => setConfText(e.target.value)}
                  className="font-mono text-xs"
                  spellCheck={false}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={confText.trim() === ''}
                  onClick={importConf}
                >
                  {t('system.egressRoutes.importConfAction', 'Fill from config')}
                </Button>
              </div>
            </FormField>
            <FormField
              label={t('system.egressRoutes.nordPreset', 'NordVPN preset')}
              description={t(
                'system.egressRoutes.nordPresetHelp',
                'Name a country or a server and the endpoint and public key are looked up.',
              )}
              error={nord.error?.message}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="w-40"
                  value={draft.nordCountry}
                  onChange={(e) => patch({ nordCountry: e.target.value })}
                  placeholder={t('system.egressRoutes.nordCountry', 'Country')}
                />
                <Input
                  className="w-40"
                  value={draft.nordServer}
                  onChange={(e) => patch({ nordServer: e.target.value })}
                  placeholder={t('system.egressRoutes.nordServer', 'Server')}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={
                    nord.isPending ||
                    (draft.nordCountry.trim() === '' && draft.nordServer.trim() === '')
                  }
                  onClick={() => nord.mutate()}
                >
                  {nord.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                  ) : (
                    <Wand2 className="h-3 w-3" aria-hidden />
                  )}
                  {t('system.egressRoutes.nordResolve', 'Look up')}
                </Button>
              </div>
            </FormField>
            <FormField label={t('system.egressRoutes.wgAddress', 'Interface address')} required>
              <Input
                value={draft.wgAddress}
                onChange={(e) => patch({ wgAddress: e.target.value })}
                placeholder="10.5.0.2/32"
              />
            </FormField>
            <FormField label={t('system.egressRoutes.wgEndpoint', 'Peer endpoint')} required>
              <Input
                value={draft.wgEndpoint}
                onChange={(e) => patch({ wgEndpoint: e.target.value })}
                placeholder="vpn.example.com:51820"
              />
            </FormField>
            <FormField label={t('system.egressRoutes.wgPublicKey', 'Peer public key')} required>
              <Input
                value={draft.wgPublicKey}
                onChange={(e) => patch({ wgPublicKey: e.target.value })}
                className="font-mono text-xs"
              />
            </FormField>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label={t('system.egressRoutes.wgDns', 'DNS')}>
                <Input
                  value={draft.wgDns}
                  onChange={(e) => patch({ wgDns: e.target.value })}
                  placeholder="192.0.2.1"
                />
              </FormField>
              <FormField label={t('system.egressRoutes.wgMtu', 'MTU')} required>
                <Input
                  inputMode="numeric"
                  value={draft.wgMtu}
                  onChange={(e) => patch({ wgMtu: e.target.value })}
                />
              </FormField>
            </div>
            <FormField
              label={t('system.egressRoutes.wgPrivateKey', 'Private key')}
              description={t(
                'system.egressRoutes.secretWriteOnly',
                'Stored in the keychain; it is never shown again.',
              )}
            >
              <div className="flex items-center gap-2">
                <PasswordInput
                  value={draft.wgPrivateKey}
                  onValueChange={(wgPrivateKey) => patch({ wgPrivateKey })}
                  shown={showKey}
                  onToggleShown={() => setShowKey((s) => !s)}
                  placeholder={secretPlaceholder(secretsSet.privateKey)}
                  autoComplete="off"
                />
                {secretHint(secretsSet.privateKey)}
              </div>
            </FormField>
          </>
        )}

        <FormField
          label={t('system.egressRoutes.note', 'Note')}
          description={t('system.egressRoutes.noteHelp', 'What this route is for (optional).')}
        >
          <Input value={draft.note} onChange={(e) => patch({ note: e.target.value })} />
        </FormField>
      </div>
    </ItemFormDialog>
  )
}
