import type { ReactNode } from 'react'
import { MultiSelectDropdown, useConfirm } from '@dominevo/ui-library'
import type { OsdVirtualLayer } from '@dominevo/types'
import { Loader2 } from 'lucide-react'
import { useT } from '../i18n/index.js'
import {
  droppedLayers,
  isConfiguredLayer,
  setPositionTicked,
  tickedPositions,
  VIRTUAL_ANCHORS,
} from '../ui/osd-page-model.js'

interface OsdGeneralTabProps {
  /** `undefined` while the query has not answered: never rendered as "no layers". */
  readonly layers: readonly OsdVirtualLayer[] | undefined
  readonly onChange: (next: readonly OsdVirtualLayer[]) => void
}

/**
 * The camera's general settings. Today that is the positions of its virtual
 * layers: ticking one adds a layer (and its tab) there, unticking removes it.
 * Edited as a local draft, written by the dialog's Save.
 */
export function OsdGeneralTab({ layers, onChange }: OsdGeneralTabProps): ReactNode {
  const { t } = useT()
  const confirm = useConfirm()
  const options = VIRTUAL_ANCHORS.map((anchor) => ({
    id: anchor,
    label: t(`virtual.anchor.${anchor}`),
  }))

  const apply = async (selected: readonly string[]): Promise<void> => {
    if (layers === undefined) return
    const wanted = new Set(selected)
    const next = VIRTUAL_ANCHORS.reduce(
      (draft, anchor) => setPositionTicked(draft, anchor, wanted.has(anchor)),
      layers,
    )
    const dropped = droppedLayers(layers, next)
    const [first] = dropped
    // A layer the operator set up is not removed unasked; a fresh one is.
    if (first !== undefined && dropped.some(isConfiguredLayer)) {
      const count = dropped.length
      const ok = await confirm({
        title: t('general.removeTitle', {
          count,
          position: t(`virtual.anchor.${first.position}`),
        }),
        message: t('general.removeBody', { count }),
        confirmLabel: t('general.removeConfirm'),
        cancelLabel: t('common.cancel'),
        variant: 'danger',
      })
      if (!ok) return
    }
    onChange(next)
  }

  return (
    <div className="space-y-2" data-testid="osd-general">
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-foreground">{t('virtual.title')}</h3>
        <p className="text-xs text-foreground-subtle">{t('virtual.hint')}</p>
      </div>
      {layers === undefined ? (
        <div className="flex items-center gap-2 text-xs text-foreground-subtle">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('virtual.loading')}
        </div>
      ) : (
        <MultiSelectDropdown
          label={t('general.positions')}
          options={options}
          selected={tickedPositions(layers)}
          onChange={(selected) => void apply(selected)}
        />
      )}
    </div>
  )
}
