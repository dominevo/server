import { useEffect, useState, type ReactNode } from 'react'
import {
  Badge,
  Button,
  Checkbox,
  useOsdManagerPreviewSlot,
  useOsdManagerSetSlotCameraEnabled,
} from '@dominevo/ui-library'
import type {
  OsdNamedTemplate,
  OsdRenderResult,
  OsdSlotBinding,
  OsdSlotView,
} from '@dominevo/types'
import { Loader2, RefreshCw } from 'lucide-react'
import { useT } from '../i18n/index.js'
import { outcomeLabel, outcomeTone } from '../ui/osd-page-model.js'
import { OsdSourceEditor } from './OsdSourceEditor.js'

interface OsdCameraSectionProps {
  readonly deviceId: number
  readonly slot: OsdSlotView
  readonly binding: OsdSlotBinding
  readonly onBindingChange: (next: OsdSlotBinding) => void
  readonly templates: readonly OsdNamedTemplate[]
  readonly onRefreshCurrent?: () => void | Promise<unknown>
  readonly refreshingCurrent?: boolean
}

/** One layer: a single choice, and the control that choice needs. No title row inside. */
export function OsdCameraSection({
  deviceId,
  slot,
  binding: draft,
  onBindingChange,
  templates,
  onRefreshCurrent,
  refreshingCurrent = false,
}: OsdCameraSectionProps): ReactNode {
  const { t } = useT()
  const [preview, setPreview] = useState<OsdRenderResult | undefined>(undefined)
  const [cameraEnabled, setCameraEnabled] = useState(slot.cameraEnabled)
  const previewSlot = useOsdManagerPreviewSlot()
  const setSlotCameraEnabled = useOsdManagerSetSlotCameraEnabled()
  const busy = previewSlot.isPending || setSlotCameraEnabled.isPending
  const error = previewSlot.error ?? setSlotCameraEnabled.error
  const source = draft.source

  useEffect(() => {
    if (!setSlotCameraEnabled.isPending) setCameraEnabled(slot.cameraEnabled)
  }, [slot.cameraEnabled, setSlotCameraEnabled.isPending])

  async function handlePreview(): Promise<void> {
    const result = await previewSlot.mutateAsync({
      deviceId,
      slotId: slot.slotId,
      binding: draft,
    })
    setPreview(result)
  }

  return (
    <div className="space-y-4" data-testid="osd-camera-section">
      <OsdSourceEditor
        deviceId={deviceId}
        source={source}
        templates={templates}
        onChange={(next) => onBindingChange({ ...draft, source: next })}
        fieldKey={slot.slotId}
        valueTestId={`osd-value-${slot.slotId}`}
      />

      <label className="flex items-center gap-2 text-xs text-foreground">
        <Checkbox
          checked={cameraEnabled}
          disabled={busy}
          data-testid="osd-slot-camera-enabled"
          // save-discard: live control — this switches the overlay on the camera itself and reads it back
          onChange={(e) => {
            const next = e.target.checked
            setCameraEnabled(next)
            void setSlotCameraEnabled
              .mutateAsync({ deviceId, slotId: slot.slotId, enabled: next })
              .then(() => onRefreshCurrent?.())
              .catch(() => setCameraEnabled(slot.cameraEnabled))
          }}
        />
        {t('slot.showOnCamera')}
      </label>

      <label className="flex items-center gap-2 text-xs text-foreground">
        <Checkbox
          checked={draft.enabled}
          onChange={(e) => onBindingChange({ ...draft, enabled: e.target.checked })}
        />
        {t('slot.bindingEnabled')}
      </label>

      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-surface px-3 py-2"
        data-testid="osd-slot-current-value"
      >
        <div className="min-w-0">
          <p className="text-caption uppercase tracking-wide text-foreground-muted">
            {t('slot.currentOnCamera')}
          </p>
          <p className="truncate text-sm text-foreground">
            {slot.cameraText !== undefined && slot.cameraText !== ''
              ? `"${slot.cameraText}"`
              : t('slot.blankUnread')}
          </p>
        </div>
        {onRefreshCurrent !== undefined ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || refreshingCurrent}
            onClick={() => void onRefreshCurrent()}
            data-testid="osd-slot-refresh-current"
          >
            {refreshingCurrent ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {t('slot.refresh')}
          </Button>
        ) : null}
      </div>

      <div className="space-y-3 border-t border-border pt-3" data-testid="osd-slot-section-preview">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="text-caption text-foreground-subtle">{t('slot.previewHint')}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void handlePreview()}
          >
            {t('slot.preview')}
          </Button>
        </div>

        {error ? (
          <p className="text-xs text-danger" role="alert">
            {error.message}
          </p>
        ) : null}

        {preview ? (
          <div className="flex items-center gap-2 text-xs">
            <Badge variant={outcomeTone(preview.outcome)}>{outcomeLabel(preview.outcome)}</Badge>
            <span className="text-foreground-muted">
              {preview.text ? `"${preview.text}"` : t('slot.blank')}
            </span>
          </div>
        ) : (
          <p className="text-xs text-foreground-subtle">{t('slot.runPreview')}</p>
        )}
      </div>
    </div>
  )
}
