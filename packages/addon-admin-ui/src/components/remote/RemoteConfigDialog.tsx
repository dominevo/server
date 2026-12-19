/**
 * The Remote extension's modal (D963, D964, planning#1340): the LAYOUT of a media
 * player's remote — pick the template, see which of its keys this player can
 * send, edit the layout. What a key does is the Commands modal's. Nothing is
 * written here: "Keep" hands the edited configuration to the Customize tab's
 * draft (the tab's Save writes it, planning#675).
 */
import { type DeviceInfo, type RemoteLayoutPayload } from '@dominevo/types'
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
  layoutOf,
  RemoteGrid,
  useMediaPlayerCommandsDescribe,
  useTemplateList,
} from '@dominevo/ui-library'
import { Pencil } from 'lucide-react'
import { type ReactNode, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { checkForSave } from './remote-config-model'
import { type RemoteEditorConfig } from './remote-editor-config'
import { RemoteRoleResolutionContext } from './remote-role-resolution-context'
import { RemoteSourcesContext } from './remote-sources-context'
import { type TemplateDraft, TemplateEditorBody } from './TemplateEditorDialog'
import { useStoredEditorConfig } from './use-remote-editor-config'
import { useTemplateSave } from './useTemplateSave'

export interface RemoteConfigDialogProps {
  readonly device: DeviceInfo
  readonly open: boolean
  /** The configuration the tab's draft holds, shown instead of the stored one. */
  readonly kept?: RemoteEditorConfig | null
  /** The operator confirmed the edit: the tab's draft takes this configuration. */
  readonly onKeep: (config: RemoteEditorConfig) => string | null
  readonly onClose: () => void
}

export function RemoteConfigDialog({
  device,
  open,
  kept = null,
  onKeep,
  onClose,
}: RemoteConfigDialogProps): ReactNode {
  const { t } = useTranslation()
  const stored = useStoredEditorConfig(device.id, open)
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent width="xl" placement="sheet-on-mobile" scroll="body">
        {stored.data === undefined ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('remote.dialog.title', { name: device.name })}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              {stored.status === 'error' ? (
                <ErrorBox
                  title={t('remote.dialog.unreadable')}
                  message={stored.error?.message ?? ''}
                  onRetry={() => stored.refetch()}
                />
              ) : (
                <p role="status" className="text-xs text-foreground-subtle">
                  {t('remote.dialog.loading')}
                </p>
              )}
            </DialogBody>
          </>
        ) : (
          <DialogForm
            device={device}
            initial={kept ?? stored.data}
            onKeep={onKeep}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The number of distinct keys of `layout` this player cannot send. */
function unresolvedKeys(layout: RemoteLayoutPayload, resolved: ReadonlySet<string>): number {
  return new Set(layout.buttons.map((b) => b.role).filter((role) => !resolved.has(role))).size
}

interface LayoutCardProps {
  readonly id: string
  readonly name: string
  /** Null: the layout the remote derives from the commands the player has. */
  readonly layout: RemoteLayoutPayload | null
  readonly note?: string
  readonly selected: boolean
  readonly resolved: ReadonlySet<string>
  /** False until the player's commands answered: the resolution is not known yet. */
  readonly loaded: boolean
  readonly onSelect: () => void
}

/** One layout to pick: its preview drawn with this player's keys, and how many of them resolve. */
function LayoutCard({
  id,
  name,
  layout,
  note,
  selected,
  resolved,
  loaded,
  onSelect,
}: LayoutCardProps): ReactNode {
  const { t } = useTranslation()
  const badgeId = useId()
  const unresolved = layout === null || !loaded ? null : unresolvedKeys(layout, resolved)
  return (
    <div
      className={`relative flex flex-col gap-2 rounded-lg border p-3 transition-colors ${
        selected
          ? 'border-primary bg-primary/10'
          : 'border-border bg-surface hover:bg-surface-hover'
      }`}
    >
      {layout !== null && (
        // The preview is a picture of the layout: its keys are not controls, the card's button is.
        <div
          className="pointer-events-none mx-auto w-full max-w-[9rem]"
          data-testid="remote-preview"
          inert
        >
          <RemoteGrid grid={layout} label={name} compact boundRoles={resolved} />
        </div>
      )}
      <div className="flex flex-col items-start gap-1">
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={selected}
          aria-describedby={unresolved === null ? undefined : badgeId}
          onClick={onSelect}
          data-testid={`remote-template-${id}`}
          className="h-auto p-0 text-sm font-medium text-foreground after:absolute after:inset-0 after:content-[''] hover:bg-transparent"
        >
          {name}
        </Button>
        {note !== undefined && <span className="text-xs text-foreground-muted">{note}</span>}
        {unresolved !== null && (
          <Badge
            variant={unresolved === 0 ? 'success' : 'warning'}
            size="sm"
            id={badgeId}
            data-testid="remote-resolution-note"
          >
            {unresolved === 0
              ? t('remote.dialog.allResolved')
              : t('remote.dialog.unresolvedBadge', { count: unresolved })}
          </Badge>
        )}
      </div>
    </div>
  )
}

interface FormProps {
  readonly device: DeviceInfo
  readonly initial: RemoteEditorConfig
  readonly onKeep: (config: RemoteEditorConfig) => string | null
  readonly onClose: () => void
}

function DialogForm({ device, initial, onKeep, onClose }: FormProps): ReactNode {
  // Why the draft did not take the edit; the dialog stays open so nothing is lost.
  const [keepRefusal, setKeepRefusal] = useState<string | null>(null)
  const { t } = useTranslation()
  const [config, setConfig] = useState<RemoteEditorConfig>(initial)
  // The layout editor takes the dialog body over without closing the dialog; the
  // chosen template lives in `config` and survives the round trip.
  const [editing, setEditing] = useState<TemplateDraft | null>(null)
  const layoutSave = useTemplateSave()
  const templates = useTemplateList({ kind: 'remote' })
  const described = useMediaPlayerCommandsDescribe({ deviceId: device.id })

  const resolutions = useMemo(
    () => new Map((described.data?.roles ?? []).map((r) => [r.role, r.resolution] as const)),
    [described.data],
  )
  // The keys of the layout this player can send; the others are drawn as not available.
  const resolved = useMemo(
    () =>
      new Set(
        (described.data?.roles ?? []).filter((r) => r.resolution !== 'absent').map((r) => r.role),
      ),
    [described.data],
  )
  const check = checkForSave(config)
  const template = (templates.data ?? []).find((r) => r.id === config.layoutTemplateId)

  if (editing !== null) {
    return (
      <RemoteRoleResolutionContext.Provider value={resolutions}>
        <RemoteSourcesContext.Provider value={config.sources}>
          <TemplateEditorBody
            key={editing.id ?? 'new'}
            draft={editing}
            saving={layoutSave.saving}
            error={layoutSave.error}
            back={{
              label: device.name,
              title: t('remote.layout.editorTitle', { name: editing.name }),
              onBack: () => setEditing(null),
            }}
            onSave={(next) =>
              void layoutSave.save(next).then((saved) => {
                if (saved) setEditing(null)
              })
            }
            onClose={() => setEditing(null)}
          />
        </RemoteSourcesContext.Provider>
      </RemoteRoleResolutionContext.Provider>
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('remote.dialog.title', { name: device.name })}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <p className="text-sm text-foreground-muted">{t('remote.dialog.layoutIntro')}</p>
        <div
          role="group"
          aria-label={t('remote.dialog.template')}
          className="grid grid-cols-2 gap-3 md:grid-cols-4"
          data-testid="remote-templates"
        >
          <LayoutCard
            id="derived"
            name={t('remote.dialog.noTemplate')}
            note={t('remote.dialog.derivedHint')}
            layout={null}
            selected={config.layoutTemplateId === null}
            resolved={resolved}
            loaded={described.data !== undefined}
            onSelect={() => setConfig((prev) => ({ ...prev, layoutTemplateId: null }))}
          />
          {(templates.data ?? []).map((row) => (
            <LayoutCard
              key={row.id}
              id={row.id}
              name={row.name}
              layout={layoutOf(row.payload)}
              selected={config.layoutTemplateId === row.id}
              resolved={resolved}
              loaded={described.data !== undefined}
              onSelect={() => setConfig((prev) => ({ ...prev, layoutTemplateId: row.id }))}
            />
          ))}
        </div>
        {templates.data !== undefined && templates.data.length === 0 && (
          <p className="text-xs text-foreground-muted">{t('remote.dialog.noTemplatesHint')}</p>
        )}
        {template !== undefined && (
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                layoutSave.clearError()
                setEditing({
                  id: template.id,
                  kind: template.kind,
                  name: template.name,
                  payload: template.payload,
                })
              }}
              data-testid="remote-edit-layout"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
              {t('remote.editTemplate')}
            </Button>
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        {keepRefusal !== null && (
          <p role="alert" className="text-xs text-danger" data-testid="remote-keep-refusal">
            {keepRefusal}
          </p>
        )}
        <Button variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          disabled={check.config === null}
          onClick={() => {
            if (check.config === null) return
            const refusal = onKeep(check.config)
            if (refusal === null) onClose()
            else setKeepRefusal(refusal)
          }}
          data-testid="remote-save"
        >
          {t('customize.table.keep')}
        </Button>
      </DialogFooter>
    </>
  )
}
