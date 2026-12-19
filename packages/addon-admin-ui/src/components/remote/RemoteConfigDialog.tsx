/**
 * The Remote extension's modal (D963, D964, planning#1340): the LAYOUT of a media
 * player's remote — pick the template, see which of its keys this player can
 * send, edit the layout. What a key does is the Commands modal's. Nothing is
 * written here: "Keep" hands the edited configuration to the Customize tab's
 * draft (the tab's Save writes it, planning#675).
 */
import { type DeviceInfo } from '@dominevo/types'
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
  layoutOf,
  RemoteGrid,
  Select,
  useMediaPlayerCommandsDescribe,
  useTemplateList,
} from '@dominevo/ui-library'
import { Pencil } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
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
  const layout = template === undefined ? null : layoutOf(template.payload)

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

  const unresolved =
    layout === null || described.data === undefined
      ? null
      : new Set(layout.buttons.map((b) => b.role).filter((role) => !resolved.has(role))).size
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('remote.dialog.title', { name: device.name })}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <p className="text-sm text-foreground-muted">{t('remote.dialog.layoutIntro')}</p>
        <div className="max-w-sm">
          <FormField label={t('remote.dialog.template')}>
            <Select
              value={config.layoutTemplateId ?? ''}
              options={[
                { value: '', label: t('remote.dialog.noTemplate') },
                ...(templates.data ?? []).map((r) => ({
                  value: r.id,
                  label: r.name,
                })),
              ]}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  layoutTemplateId: e.target.value === '' ? null : e.target.value,
                }))
              }
              data-testid="remote-template"
            />
          </FormField>
        </div>
        {templates.data !== undefined && templates.data.length === 0 && (
          <p className="text-xs text-foreground-muted">{t('remote.dialog.noTemplatesHint')}</p>
        )}
        {layout !== null && (
          <div className="mx-auto w-full max-w-xs" data-testid="remote-preview">
            <RemoteGrid
              grid={layout}
              label={t('remote.dialog.preview')}
              boundRoles={resolved}
              selectedId={null}
            />
            <p
              className="mt-2 text-center text-caption text-foreground-muted"
              data-testid="remote-resolution-note"
            >
              {unresolved === null
                ? t('remote.dialog.loading')
                : unresolved === 0
                  ? t('remote.dialog.allResolved')
                  : t('remote.dialog.unresolved', { count: unresolved })}
            </p>
          </div>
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
