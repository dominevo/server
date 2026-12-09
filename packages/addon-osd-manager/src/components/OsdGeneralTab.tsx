import type { ReactNode } from 'react'
import { MultiSelectDropdown } from '@dominevo/ui-library'
import type { OsdVirtualLayer } from '@dominevo/types'
import { Loader2 } from 'lucide-react'
import { useT } from '../i18n/index.js'
import { setPositionTicked, tickedPositions, VIRTUAL_ANCHORS } from '../ui/osd-page-model.js'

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
  const options = VIRTUAL_ANCHORS.map((anchor) => ({
    id: anchor,
    label: t(`virtual.anchor.${anchor}`),
  }))

  const apply = (selected: readonly string[]): void => {
    if (layers === undefined) return
    const wanted = new Set(selected)
    onChange(
      VIRTUAL_ANCHORS.reduce(
        (draft, anchor) => setPositionTicked(draft, anchor, wanted.has(anchor)),
        layers,
      ),
    )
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
          onChange={apply}
        />
      )}
    </div>
  )
}
