/**
 * One node of an addon's own network page: its report (read through the addon's
 * `meshNodeDiagnostics`) and, where the radio supports it, removal behind a confirmation that
 * stays open with a spinner until the removal settles. A field the node did not report is "—".
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { MeshFeatures, MeshNode, MeshNodeDiagnostics, MeshTopology } from '@dominevo/types'
import { Check, Trash2 } from 'lucide-react'
import { useUiText } from '../../contexts/ui-text'
import { Button } from '../../primitives/button'
import { Checkbox } from '../../primitives/checkbox'
import { Input } from '../../primitives/input'
import { Skeleton } from '../../primitives/skeleton'
import { useConfirm } from '../confirm-dialog'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../../primitives/dialog'
import { ErrorBox } from '../error-box'
import { StatusBadge } from '../status-badge'
import { formatLastSeen } from '../../lib/format-last-seen'
import { parentRouterOf } from './device-mesh-model'
import { useMeshRoleLabel } from './mesh-labels'
import type { MeshPageApi } from './mesh-page-client'

const UNKNOWN = '—'
const text = (v: string | number | null | undefined): string =>
  v === null || v === undefined || v === '' ? UNKNOWN : String(v)

export interface MeshPageNodeDialogProps {
  readonly api: MeshPageApi
  readonly networkId: string
  readonly node: MeshNode
  readonly topology: MeshTopology
  readonly features: MeshFeatures
  /** Replaces the default removal warning (the addon's own, already translated). */
  readonly removeMessage?: string
  readonly onClose: () => void
  /** The network changed (a node was removed): read the snapshot again. */
  readonly onChanged: () => void
}

export function MeshPageNodeDialog({
  api,
  networkId,
  node,
  topology,
  features,
  removeMessage,
  onClose,
  onChanged,
}: MeshPageNodeDialogProps): ReactNode {
  const t = useUiText()
  const confirm = useConfirm()
  const roleLabel = useMeshRoleLabel()
  const [report, setReport] = useState<MeshNodeDiagnostics | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [force, setForce] = useState(false)
  const [block, setBlock] = useState(false)
  const [draftName, setDraftName] = useState(node.label)
  const [alsoExternal, setAlsoExternal] = useState(true)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)

  useEffect(() => {
    let alive = true
    setReport(undefined)
    setError(null)
    api.diagnostics(networkId, node.nodeKey).then(
      (answer) => {
        if (alive) setReport(answer)
      },
      (err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      },
    )
    return () => {
      alive = false
    }
  }, [api, networkId, node.nodeKey, nonce])

  const retry = useCallback(() => setNonce((n) => n + 1), [])
  const parent = parentRouterOf(topology, node.nodeKey)
  const online = report?.online !== undefined ? report.online : node.online

  const nextName = draftName.trim()
  const mirror = features.externalRename
  // save-discard: a one-shot Save button on a live network, not a settings draft
  const rename = async (): Promise<void> => {
    setRenaming(true)
    setRenameError(null)
    try {
      const result = await api.renameNode(
        networkId,
        node.nodeKey,
        nextName,
        mirror !== undefined && alsoExternal,
      )
      if (!result.renamed) {
        setRenameError(
          result.error ?? t('uiLibrary.deviceMesh.renameRefused', 'The network refused the name.'),
        )
        return
      }
      onChanged()
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err))
    } finally {
      setRenaming(false)
    }
  }

  const remove = async (): Promise<void> => {
    let left = false
    const finished = await confirm({
      title: t('uiLibrary.deviceMesh.removeTitle', 'Remove {{label}}?', { label: node.label }),
      message:
        removeMessage ??
        t(
          'uiLibrary.deviceMesh.removeMessage',
          'The node leaves the network. It has to be paired again to come back.',
        ),
      confirmLabel: t('uiLibrary.deviceMesh.removeNode', 'Remove node'),
      variant: 'danger',
      action: async () => {
        const result = await api.removeNode(networkId, node.nodeKey, {
          force: features.supportsForceRemove && force,
          block: features.supportsBlock && block,
        })
        if (!result.removed) {
          throw new Error(
            result.error ?? t('uiLibrary.deviceMesh.removeRefused', 'The network refused.'),
          )
        }
        left = true
        // Off the network, but its addon could not finish: said here, and the same button retries.
        if (result.error !== undefined) throw new Error(result.error)
      },
    })
    // Cancelled after the node left: the list is stale all the same.
    if (!finished && !left) return
    onChanged()
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent width="lg" placement="sheet-on-mobile" scroll="body">
        <DialogHeader>
          <div className="flex min-w-0 flex-col gap-1">
            <DialogTitle>
              {t('uiLibrary.deviceMesh.nodeDetail', 'Node: {{label}}', { label: node.label })}
            </DialogTitle>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={online === null ? 'unknown' : online ? 'online' : 'offline'} />
              <span className="text-xs text-foreground-muted">{roleLabel(node.role)}</span>
            </div>
          </div>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-3">
            {error !== null && (
              <ErrorBox
                message={t('uiLibrary.deviceMesh.diagFailed', 'The node report could not be read.')}
                onRetry={retry}
              />
            )}
            {error === null && report === undefined && <Skeleton className="h-24 w-full" />}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <Fact
                label={t('uiLibrary.deviceMesh.product', 'Product')}
                value={text(
                  [
                    report?.manufacturer ?? node.manufacturer ?? node.vendor,
                    report?.model ?? node.model,
                  ]
                    .filter((x) => x !== null && x !== undefined)
                    .join(' '),
                )}
              />
              <Fact
                label={t('uiLibrary.deviceMesh.parent', 'Parent')}
                value={text(parent?.label)}
              />
              <Fact label="LQI" value={text(report?.lqi ?? node.lqi)} />
              <Fact
                label={t('uiLibrary.deviceMesh.firmware', 'Firmware')}
                value={text(report?.softwareVersion)}
              />
              <Fact
                label={t('uiLibrary.deviceMesh.powerSource', 'Power source')}
                value={text(report?.powerSource)}
              />
              <Fact
                label={t('uiLibrary.deviceMesh.extAddress', 'Address')}
                value={text(report?.address)}
              />
              <Fact
                label={t('uiLibrary.deviceMesh.lastSeen', 'Last seen')}
                value={
                  report?.lastSeenAt == null
                    ? UNKNOWN
                    : (formatLastSeen(report.lastSeenAt, t) ?? UNKNOWN)
                }
              />
            </dl>
            {features.supportsRename === true && (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <label className="flex flex-col gap-1 text-xs text-foreground-muted">
                  {t('uiLibrary.deviceMesh.renameField', 'Name')}
                  <Input
                    value={draftName}
                    disabled={renaming}
                    onChange={(e) => setDraftName(e.target.value)}
                  />
                </label>
                {mirror !== undefined && (
                  <label className="flex items-center gap-2 text-xs text-foreground-muted">
                    <Checkbox
                      checked={alsoExternal}
                      onChange={(e) => setAlsoExternal(e.target.checked)}
                    />
                    {t('uiLibrary.deviceMesh.renameAlsoExternal', 'Rename in {{label}} too', {
                      label: mirror.label,
                    })}
                  </label>
                )}
                {renameError !== null && <ErrorBox message={renameError} />}
                <div>
                  <Button
                    size="sm"
                    disabled={renaming || nextName === '' || nextName === node.label}
                    onClick={() => void rename()}
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden />
                    {t('uiLibrary.deviceMesh.renameSave', 'Save name')}
                  </Button>
                </div>
              </div>
            )}
            {features.supportsRemove && (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                {features.supportsForceRemove && (
                  <label className="flex items-center gap-2 text-xs text-foreground-muted">
                    <Checkbox checked={force} onChange={(e) => setForce(e.target.checked)} />
                    {t('uiLibrary.deviceMesh.removeForce', 'Remove even if it does not answer')}
                  </label>
                )}
                {features.supportsBlock && (
                  <label className="flex items-center gap-2 text-xs text-foreground-muted">
                    <Checkbox checked={block} onChange={(e) => setBlock(e.target.checked)} />
                    {t('uiLibrary.deviceMesh.removeBlock', 'Keep it from joining again')}
                  </label>
                )}
                <div>
                  <Button variant="danger" size="sm" onClick={() => void remove()}>
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    {t('uiLibrary.deviceMesh.removeNode', 'Remove node')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <dt className="shrink-0 text-xs text-foreground-subtle">{label}</dt>
      <dd className="min-w-0 truncate text-right text-foreground" title={value}>
        {value}
      </dd>
    </div>
  )
}
