/**
 * Add or edit one source of a remote: a name, a kind (channel, app, input), for
 * a channel a number, and how the provider reaches it (a binding), edited with
 * the same panel the keys use. A channel may be number-only. The dialog holds a
 * draft; the rules are the schema's, read back through `draftIssues`.
 */
import { type RemoteEditorConfig } from './remote-editor-config'
import type { MediaSourceKind, RemoteSource } from '@dominevo/types'
import { MEDIA_SOURCE_KINDS } from '@dominevo/types'
import { Button, FormField, Input, ItemFormDialog, Select } from '@dominevo/ui-library'
import { type ReactNode, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeviceManagerListDeviceIdsByCaps } from '@dominevo/ui-library'
import { useAutomationDevices } from '../../pages/build/automation/automation-data'
import { CommandPanel } from './CommandPanel'
import {
  BLANK_SOURCE_DRAFT,
  draftIssues,
  type BindableRole,
  draftOfSource,
  IR_CAP,
  type SourceDraft,
  upsertSource,
} from './remote-config-model'
import { type SourceDialogField, issuesFor, issueText } from './source-text'

export interface SourceDialogProps {
  readonly config: RemoteEditorConfig
  /** The source being edited, or null to add one. */
  readonly source: RemoteSource | null
  readonly onClose: () => void
  readonly onSave: (next: RemoteEditorConfig) => void
}

function Errors({ lines }: { readonly lines: readonly string[] }): ReactNode {
  if (lines.length === 0) return null
  return (
    <div role="alert" className="space-y-0.5 text-xs text-danger">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  )
}

function isSourceKind(value: string): value is MediaSourceKind {
  return MEDIA_SOURCE_KINDS.some((kind) => kind === value)
}

export function SourceDialog({ config, source, onClose, onSave }: SourceDialogProps): ReactNode {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<SourceDraft>(
    source === null ? BLANK_SOURCE_DRAFT : draftOfSource(source),
  )
  const [touched, setTouched] = useState(false)
  const issues = useMemo(
    () => draftIssues(config, draft, source?.id ?? null),
    [config, draft, source],
  )
  const patch = (next: Partial<SourceDraft>): void => setDraft((prev) => ({ ...prev, ...next }))
  const lines = (field: SourceDialogField): readonly string[] =>
    touched ? issuesFor(issues, field).map((i) => issueText(i, t)) : []

  const save = (): void => {
    setTouched(true)
    if (issues.length > 0) return
    onSave(upsertSource(config, draft, source?.id ?? null))
  }
  const devices = useAutomationDevices()
  const transmitterIds = useDeviceManagerListDeviceIdsByCaps({
    capNames: [IR_CAP],
  })
  const transmitters = useMemo(() => {
    const ids = new Set(transmitterIds.data ?? [])
    return devices.filter((d) => ids.has(d.id))
  }, [devices, transmitterIds.data])
  // The key editor's role: the source itself (a custom, named one, so a library suggestion matches by name).
  const role: BindableRole = {
    role: `source:${source?.id ?? 'new'}`,
    name: draft.name,
    custom: true,
    inLayout: true,
  }

  return (
    <ItemFormDialog
      open
      onClose={onClose}
      title={
        source === null ? t('remote.sources.dialog.addTitle') : t('remote.sources.dialog.editTitle')
      }
      testId="source-dialog"
      footer={
        <Button onClick={save} data-testid="source-save">
          {t('common.save')}
        </Button>
      }
    >
      <div className="space-y-4">
        <FormField label={t('remote.sources.dialog.kind')}>
          <Select
            value={draft.kind}
            options={MEDIA_SOURCE_KINDS.map((kind) => ({
              value: kind,
              label: t(`remote.sources.kind.${kind}`),
            }))}
            onChange={(e) => {
              if (isSourceKind(e.target.value)) patch({ kind: e.target.value })
            }}
            data-testid="source-kind"
          />
        </FormField>
        <FormField label={t('remote.sources.dialog.name')}>
          <Input
            value={draft.name}
            state={lines('name').length > 0 ? 'error' : 'default'}
            onChange={(e) => patch({ name: e.target.value })}
            data-testid="source-name"
          />
        </FormField>
        <Errors lines={lines('name')} />
        {draft.kind === 'channel' && (
          <>
            <FormField
              label={t('remote.sources.dialog.number')}
              description={t('remote.sources.dialog.numberHint')}
            >
              <Input
                value={draft.number}
                inputMode="numeric"
                state={lines('number').length > 0 ? 'error' : 'default'}
                onChange={(e) => patch({ number: e.target.value })}
                data-testid="source-number"
              />
            </FormField>
            <Errors lines={lines('number')} />
          </>
        )}
        <CommandPanel
          role={role}
          roles={[role]}
          name={draft.name === '' ? t('remote.sources.dialog.binding') : draft.name}
          config={config}
          binding={draft.binding ?? undefined}
          devices={devices}
          transmitters={transmitters}
          plain
          testable={false}
          testResult={null}
          onBind={(action) => patch({ binding: { action } })}
          onUseBinding={(binding) => patch({ binding })}
          onClear={() => patch({ binding: null })}
        />
        <Errors lines={lines('binding')} />
      </div>
    </ItemFormDialog>
  )
}
