/**
 * "Points n/m ▾": a compact multi-select of the points a History block
 * draws. Every point starts on. The selector lists one row per point, with
 * None in its header and All beside it; the state is the OFF set, as
 * everywhere in the History view.
 */
import { useMemo, type JSX } from 'react'
import { useUiText } from '../../contexts/ui-text'
import { useSelectorLabels } from '../../selector/web/use-selector-labels'
import { Button } from '../../primitives/button'
import type { SelectorOption } from '../../selector/core/selector-types'
import { Selector } from '../../selector/web/Selector'

export interface PointOption {
  readonly id: string
  readonly label: string
}

export interface PointsSelectProps {
  readonly points: readonly PointOption[]
  /** Ids switched OFF. Empty = all on. */
  readonly off: ReadonlySet<string>
  readonly onChange: (off: ReadonlySet<string>) => void
  readonly testId?: string
}

export function PointsSelect({ points, off, onChange, testId }: PointsSelectProps): JSX.Element {
  const t = useUiText()
  const baseLabels = useSelectorLabels()
  const labels = useMemo(
    () => ({ ...baseLabels, clear: t('uiLibrary.history.noPoints', 'None') }),
    [baseLabels, t],
  )
  const options = useMemo(
    (): readonly SelectorOption[] => points.map((p) => ({ value: p.id, label: p.label })),
    [points],
  )
  const on = points.filter((p) => !off.has(p.id)).map((p) => p.id)
  return (
    <Selector
      kind="multi"
      emptyMeans="none"
      trigger="chip"
      label={t('uiLibrary.history.points', 'Points')}
      summary={t('uiLibrary.history.pointsCount', 'Points {{on}}/{{total}}', {
        on: on.length,
        total: points.length,
      })}
      options={options}
      searchable={false}
      value={on}
      onChange={(next) =>
        onChange(new Set(points.filter((p) => !next.includes(p.id)).map((p) => p.id)))
      }
      labels={labels}
      testId={testId}
      footer={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange(new Set())}
          data-testid={testId === undefined ? undefined : `${testId}-all`}
        >
          {t('uiLibrary.history.allPoints', 'All')}
        </Button>
      }
    />
  )
}
