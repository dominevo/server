import type { ReactNode } from 'react'
import { Button, Checkbox, ConfirmActionButton } from '@dominevo/ui-library'
import { OsdVirtualAnchorEnum } from '@dominevo/types'
import type { OsdNamedTemplate, OsdVirtualAnchor, OsdVirtualLayer } from '@dominevo/types'
import { Loader2, Plus, Trash2 } from 'lucide-react'
import { useT } from '../i18n/index.js'
import { OsdSourceEditor } from './OsdSourceEditor.js'

const ANCHORS: readonly OsdVirtualAnchor[] = OsdVirtualAnchorEnum.options

interface AnchorPickerProps {
  readonly value: OsdVirtualAnchor
  readonly onChange: (next: OsdVirtualAnchor) => void
}

/** The nine anchors of the live picture, laid out as the picture. */
function AnchorPicker({ value, onChange }: AnchorPickerProps): ReactNode {
  const { t } = useT()
  return (
    <div
      role="radiogroup"
      aria-label={t('virtual.position')}
      className="grid w-24 grid-cols-3 gap-1"
    >
      {ANCHORS.map((anchor) => (
        <Button
          key={anchor}
          type="button"
          role="radio"
          aria-checked={anchor === value}
          aria-label={t(`virtual.anchor.${anchor}`)}
          title={t(`virtual.anchor.${anchor}`)}
          size="sm"
          variant={anchor === value ? 'primary' : 'outline'}
          className="h-6 px-0"
          onClick={() => onChange(anchor)}
        />
      ))}
    </div>
  )
}

/** A fresh layer: static text, top left, shown. */
export function newVirtualLayer(existing: readonly OsdVirtualLayer[]): OsdVirtualLayer {
  const taken = new Set(existing.map((layer) => layer.id))
  let n = existing.length + 1
  while (taken.has(`vl-${String(n)}`)) n += 1
  return {
    id: `vl-${String(n)}`,
    enabled: true,
    source: { kind: 'static', text: '' },
    position: 'top-left',
  }
}

interface VirtualLayersSectionProps {
  readonly deviceId: number
  /** `undefined` while the query has not answered: never rendered as "no layers". */
  readonly layers: readonly OsdVirtualLayer[] | undefined
  readonly templates: readonly OsdNamedTemplate[]
  readonly onChange: (next: readonly OsdVirtualLayer[]) => void
}

/** The camera's virtual layers: edited as a local draft, written by the dialog's Save. */
export function VirtualLayersSection({
  deviceId,
  layers,
  templates,
  onChange,
}: VirtualLayersSectionProps): ReactNode {
  const { t } = useT()

  const replace = (next: OsdVirtualLayer): void => {
    if (layers === undefined) return
    onChange(layers.map((layer) => (layer.id === next.id ? next : layer)))
  }

  return (
    <section className="space-y-3 border-t border-border pt-3" data-testid="osd-virtual-layers">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h3 className="text-sm font-medium text-foreground">{t('virtual.title')}</h3>
          <p className="text-xs text-foreground-subtle">{t('virtual.hint')}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={layers === undefined}
          data-testid="osd-virtual-add"
          onClick={() => {
            if (layers !== undefined) onChange([...layers, newVirtualLayer(layers)])
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          {t('virtual.add')}
        </Button>
      </div>

      {layers === undefined ? (
        <div className="flex items-center gap-2 text-xs text-foreground-subtle">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('virtual.loading')}
        </div>
      ) : null}

      {layers !== undefined && layers.length === 0 ? (
        <p className="text-xs text-foreground-subtle">{t('virtual.empty')}</p>
      ) : null}

      {(layers ?? []).map((layer, index) => (
        <div
          key={layer.id}
          className="space-y-3 rounded border border-border bg-surface p-3"
          data-testid={`osd-virtual-layer-${layer.id}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">
              {t('virtual.layerTitle', { n: index + 1 })}
            </p>
            <ConfirmActionButton
              label={t('virtual.remove')}
              icon={Trash2}
              size="sm"
              title={t('virtual.removeTitle')}
              description={t('virtual.removeBody')}
              confirmLabel={t('virtual.removeConfirm')}
              action={async () => layer.id}
              onSuccess={(id) => onChange((layers ?? []).filter((l) => l.id !== id))}
            />
          </div>
          <OsdSourceEditor
            deviceId={deviceId}
            source={layer.source}
            templates={templates}
            onChange={(source) => replace({ ...layer, source })}
            fieldKey={`virtual-${layer.id}`}
            valueTestId={`osd-virtual-value-${layer.id}`}
          />
          <div className="space-y-1">
            <p className="text-caption uppercase tracking-wide text-foreground-muted">
              {t('virtual.position')}
            </p>
            <AnchorPicker
              value={layer.position}
              onChange={(position) => replace({ ...layer, position })}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-foreground">
            <Checkbox
              checked={layer.enabled}
              onChange={(e) => replace({ ...layer, enabled: e.target.checked })}
            />
            {t('virtual.enabled')}
          </label>
        </div>
      ))}
    </section>
  )
}
