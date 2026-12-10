/**
 * TrainingBaseModelPicker — select trainable base models for a new training
 * job. Each row lists every cluster placement where that model is the
 * effective root detector (`node · device`), or “Not in use on any node”.
 *
 * Default is multi-select: Select-all-roots picks the roots the cluster
 * actually runs; Clear empties. Pass `multiple={false}` for one model at a
 * time (radio-like); “Select cluster root” picks the first cluster root (or
 * a recommended root when present).
 */
import { useUiText } from '../../contexts/ui-text'
import { useMemo, type JSX } from 'react'

import { cn } from '../../lib/cn'
import { TEXT_HINT } from '../../lib/responsive'
import { useSelectorLabels } from '../../selector/web/use-selector-labels'
import { Button } from '../../primitives/button'
import type { SelectorOption } from '../../selector/core/selector-types'
import { SelectorInlineList } from '../../selector/web/SelectorInlineList'
import {
  defaultSelectClusterRoots,
  type TrainingBaseModelPlacement,
} from './root-detector-placements'

export type { TrainingBaseModelPlacement }

export interface TrainingBaseModelRow {
  readonly modelId: string
  readonly label: string
  readonly recommended?: boolean
  readonly placements: readonly TrainingBaseModelPlacement[]
}

export interface TrainingBaseModelPickerProps {
  readonly models: readonly TrainingBaseModelRow[]
  /** Model ids that are an effective root detector on any node. */
  readonly clusterRootModelIds: readonly string[]
  readonly value: readonly string[]
  readonly onChange: (modelIds: readonly string[]) => void
  readonly disabled?: boolean
  /**
   * When false, at most one model is selected (clicking another replaces).
   * Default true.
   */
  readonly multiple?: boolean
}

function placementLine(placement: TrainingBaseModelPlacement): string {
  return `${placement.nodeId} · ${placement.label}`
}

function toggleModel(
  selected: readonly string[],
  modelId: string,
  checked: boolean,
  multiple: boolean,
): readonly string[] {
  if (!multiple) {
    return checked ? [modelId] : []
  }
  if (checked) {
    if (selected.includes(modelId)) return selected
    return [...selected, modelId]
  }
  return selected.filter((id) => id !== modelId)
}

/** Prefer a recommended cluster root; else the first root in catalog order. */
export function defaultSingleClusterRoot(
  trainableModelIds: readonly string[],
  clusterRootModelIds: readonly string[],
  models: readonly TrainingBaseModelRow[],
): string | undefined {
  const roots = defaultSelectClusterRoots(trainableModelIds, clusterRootModelIds)
  const recommended = models.find((m) => roots.includes(m.modelId) && m.recommended === true)
  if (recommended !== undefined) return recommended.modelId
  if (roots[0] !== undefined) return roots[0]
  const anyRecommended = models.find((m) => m.recommended === true)
  return anyRecommended?.modelId ?? models[0]?.modelId
}

/**
 * Select trainable base models with full multi-placement listing.
 * Multi: Select-all-roots / Clear. Single: Select cluster root / Clear.
 */
export function TrainingBaseModelPicker({
  models,
  clusterRootModelIds,
  value,
  onChange,
  disabled = false,
  multiple = true,
}: TrainingBaseModelPickerProps): JSX.Element {
  const t = useUiText()
  const labels = useSelectorLabels()
  const rows = useMemo(
    (): ReadonlyMap<string, TrainingBaseModelRow> => new Map(models.map((m) => [m.modelId, m])),
    [models],
  )
  const options = useMemo(
    (): readonly SelectorOption[] =>
      models.map((m) => ({ value: m.modelId, label: m.label, disabled })),
    [models, disabled],
  )

  return (
    <div className="space-y-2" data-testid="training-base-model-picker">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={() => {
            if (multiple) {
              onChange(
                defaultSelectClusterRoots(
                  models.map((m) => m.modelId),
                  clusterRootModelIds,
                ),
              )
              return
            }
            const one = defaultSingleClusterRoot(
              models.map((m) => m.modelId),
              clusterRootModelIds,
              models,
            )
            onChange(one === undefined ? [] : [one])
          }}
        >
          {multiple
            ? t('uiLibrary.trainingBaseModelPicker.selectAll', 'Select all roots')
            : t('uiLibrary.trainingBaseModelPicker.selectRoot', 'Select cluster root')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled || value.length === 0}
          onClick={() => onChange([])}
        >
          {t('uiLibrary.trainingBaseModelPicker.clear', 'Clear')}
        </Button>
      </div>
      <SelectorInlineList
        {...(multiple
          ? {
              kind: 'multi' as const,
              value,
              onChange: (next: readonly string[]) => onChange(next),
            }
          : {
              kind: 'single' as const,
              value: value[0] ?? null,
              onPick: (id: string) => onChange(toggleModel(value, id, !value.includes(id), false)),
            })}
        label={t('uiLibrary.trainingBaseModelPicker.models', 'Base models')}
        options={options}
        searchable={false}
        emptyMessage={t('uiLibrary.trainingBaseModelPicker.none', 'No trainable base models')}
        labels={labels}
        renderOption={(option) => {
          const model = rows.get(option.value)
          if (model === undefined) return option.label
          return (
            <span className="min-w-0 space-y-1">
              <span className="block text-sm text-foreground">
                {model.recommended
                  ? t('uiLibrary.trainingBaseModelPicker.recommended', '{{label}} (recommended)', {
                      label: model.label,
                    })
                  : model.label}
              </span>
              {model.placements.length === 0 ? (
                <span className={cn(TEXT_HINT, 'block')}>
                  {t('uiLibrary.trainingBaseModelPicker.notInUse', 'Not in use on any node')}
                </span>
              ) : (
                <span className={cn(TEXT_HINT, 'flex flex-wrap gap-x-2 gap-y-0.5')}>
                  {model.placements.map((p) => (
                    <span key={`${p.nodeId}:${p.deviceKey}`}>{placementLine(p)}</span>
                  ))}
                </span>
              )}
            </span>
          )
        }}
      />
    </div>
  )
}
