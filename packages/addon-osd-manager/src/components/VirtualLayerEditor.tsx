import type { ReactNode } from 'react'
import { Checkbox } from '@dominevo/ui-library'
import type { OsdNamedTemplate, OsdVirtualLayer } from '@dominevo/types'
import { useT } from '../i18n/index.js'
import { OsdSourceEditor } from './OsdSourceEditor.js'

interface VirtualLayerEditorProps {
  readonly deviceId: number
  readonly layer: OsdVirtualLayer
  readonly templates: readonly OsdNamedTemplate[]
  readonly onChange: (next: OsdVirtualLayer) => void
}

/**
 * One virtual layer, in its own tab: edited as a local draft, written by the
 * dialog's Save. Its position is chosen (and the layer removed) in General.
 */
export function VirtualLayerEditor({
  deviceId,
  layer,
  templates,
  onChange,
}: VirtualLayerEditorProps): ReactNode {
  const { t } = useT()
  return (
    <div className="space-y-3" data-testid={`osd-virtual-layer-${layer.id}`}>
      <OsdSourceEditor
        deviceId={deviceId}
        source={layer.source}
        templates={templates}
        onChange={(source) => onChange({ ...layer, source })}
        fieldKey={`virtual-${layer.id}`}
        valueTestId={`osd-virtual-value-${layer.id}`}
      />
      <label className="flex items-center gap-2 text-xs text-foreground">
        <Checkbox
          checked={layer.enabled}
          onChange={(e) => onChange({ ...layer, enabled: e.target.checked })}
        />
        {t('virtual.enabled')}
      </label>
    </div>
  )
}
