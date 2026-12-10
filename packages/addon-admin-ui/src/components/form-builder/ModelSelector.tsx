import { useMemo, useState } from 'react'
import { Info, ExternalLink, Cpu } from 'lucide-react'
import { buildModelVariantGroups } from '@dominevo/types'
import {
  GroupedModelSelector,
  Input,
  SelectorInlineList,
  ViewSwitch,
  useSelectorLabels,
  type SelectorOption,
} from '@dominevo/ui-library'
import type { ConfigModelSelectorField, ModelCatalogEntry } from '../../types/config-ui'
import { useTranslation } from 'react-i18next'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type TabId = 'catalog' | 'custom'

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function formatSize(entry: ModelCatalogEntry): string {
  const formats = entry.formats
  if (!formats) return ''
  const sizes = Object.values(formats)
    .filter((f): f is { url: string; sizeMB: number } => f !== undefined && f.sizeMB > 0)
    .map((f) => f.sizeMB)
  if (sizes.length === 0) return ''
  const min = Math.min(...sizes)
  const max = Math.max(...sizes)
  // i18n-ignore: unit symbol
  if (min === max) return `${min} MB`
  // i18n-ignore: unit symbol
  return `${min}-${max} MB`
}

function formatDimensions(entry: ModelCatalogEntry): string {
  return `${entry.inputSize.width}x${entry.inputSize.height}`
}

function formatFormats(entry: ModelCatalogEntry): string[] {
  if (!entry.formats) return []
  return Object.keys(entry.formats).filter(
    (k) => entry.formats[k as keyof typeof entry.formats] !== undefined,
  )
}

// ---------------------------------------------------------------------------
// Model catalog row — the body of one selector row (the core draws the tick,
// the focus ring, the disabled look and the click).
// ---------------------------------------------------------------------------

function ModelRowBody({ entry }: { entry: ModelCatalogEntry }) {
  const { t } = useTranslation()
  const size = formatSize(entry)
  const formats = formatFormats(entry)

  return (
    <span className="block min-w-0 space-y-1">
      <span className="block truncate text-xs font-semibold text-foreground">{entry.name}</span>
      <span className="block line-clamp-2 text-caption text-foreground-subtle">
        {entry.description}
      </span>
      <span className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1 text-caption text-foreground-subtle">
          <Cpu className="h-3 w-3" />
          {formatDimensions(entry)}
        </span>
        {size && <span className="text-caption text-foreground-subtle">{size}</span>}
        {formats.length > 0 && (
          <span className="flex gap-1">
            {formats.map((fmt) => (
              <span
                key={fmt}
                className="text-caption uppercase rounded bg-surface border border-border px-1 py-0.5 text-foreground-subtle font-mono"
              >
                {fmt}
              </span>
            ))}
          </span>
        )}
        {entry.labels.length > 0 && (
          <span className="text-caption text-foreground-subtle">
            {t('common.labels', { count: entry.labels.length })}
          </span>
        )}
      </span>
    </span>
  )
}

// ---------------------------------------------------------------------------
// Main ModelSelector component
// ---------------------------------------------------------------------------

interface ModelSelectorProps {
  field: ConfigModelSelectorField
  value: unknown
  onChange: (v: unknown) => void
  disabled?: boolean
}

export function ModelSelector({ field, value, onChange, disabled }: ModelSelectorProps) {
  const { t } = useTranslation()
  const selectorLabels = useSelectorLabels()
  const catalog = field.catalog ?? []
  const hasCatalog = catalog.length > 0
  // Grouped families present (yolo26 …) → use the Family→Tier→Variant selector.
  const hasGroups = buildModelVariantGroups(catalog).length > 0
  const allowCustomPath = field.allowCustomPath !== false || field.allowCustom === true

  const tabs: { id: TabId; label: string }[] = [
    ...(hasCatalog
      ? [
          {
            id: 'catalog' as TabId,
            label: t('formBuilder.modelSelector.models', 'Models ({{length}})', {
              length: catalog.length,
            }),
          },
        ]
      : []),
    ...(allowCustomPath
      ? [
          {
            id: 'custom' as TabId,
            label: t('formBuilder.modelSelector.customPath', 'Custom Path'),
          },
        ]
      : []),
  ]

  const [activeTab, setActiveTab] = useState<TabId>(hasCatalog ? 'catalog' : 'custom')

  const currentValue = value === undefined || value === null ? '' : String(value)
  const locked = disabled === true || field.disabled === true

  // The flat list: legacy entries never appear; `detail` carries the
  // description so the core's search finds a model by what it says it does.
  const listed = useMemo(() => catalog.filter((entry) => entry.legacy !== true), [catalog])
  const rowById = useMemo(() => new Map(listed.map((entry) => [entry.id, entry])), [listed])
  const options = useMemo(
    (): readonly SelectorOption[] =>
      listed.map((entry) => ({
        value: entry.id,
        label: entry.name,
        detail: entry.description,
        disabled: locked,
      })),
    [listed, locked],
  )

  return (
    <div className="space-y-3">
      {tabs.length > 1 && (
        <ViewSwitch
          ariaLabel={t('formBuilder.modelSelector.source', 'Model source')}
          options={tabs}
          value={activeTab}
          onChange={setActiveTab}
          fill
        />
      )}

      {/* Catalog tab — grouped variant selector when the catalog declares
          families (yolo26 …), else the flat selector list (face/plate/custom). */}
      {activeTab === 'catalog' && hasCatalog && hasGroups && (
        <GroupedModelSelector
          catalog={catalog}
          value={currentValue}
          onChange={(id) => onChange(id)}
          disabled={disabled || field.disabled}
        />
      )}
      {activeTab === 'catalog' && hasCatalog && !hasGroups && (
        <SelectorInlineList
          kind="single"
          label={t('formBuilder.modelSelector.list', 'Models')}
          value={currentValue === '' ? null : currentValue}
          onPick={(id) => onChange(id)}
          options={options}
          emptyMessage={t('formBuilder.modelSelector.noModels', 'No models to choose from.')}
          labels={selectorLabels}
          renderOption={(option) => {
            const entry = rowById.get(option.value)
            return entry === undefined ? option.label : <ModelRowBody entry={entry} />
          }}
        />
      )}

      {/* Fallback when no catalog is available */}
      {activeTab === 'catalog' && !hasCatalog && (
        <div className="rounded-md border border-info/30 bg-info/5 px-3 py-2 flex items-start gap-2">
          <Info className="h-3.5 w-3.5 text-info shrink-0 mt-0.5" />
          <p className="text-caption text-foreground-subtle leading-relaxed">
            {t(
              'formBuilder.modelSelector.noPredefinedModelsAvailableUse',
              'No predefined models available. Use the Custom Path tab to specify a model file path or URL.',
            )}
          </p>
        </div>
      )}

      {/* Custom path tab */}
      {activeTab === 'custom' && allowCustomPath && (
        <div className="space-y-2">
          <Input
            type="text"
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-primary focus:ring-1 focus:ring-primary/30 outline-none disabled:opacity-50"
            placeholder={t(
              'formBuilder.modelSelector.enterPathLikeDataModels',
              'Enter path like /data/models/custom.onnx or https://...',
            )}
            value={currentValue}
            disabled={disabled || field.disabled}
            onChange={(e) => onChange(e.target.value)}
          />
          {field.acceptFormats && field.acceptFormats.length > 0 && (
            <p className="text-caption text-foreground-subtle">
              {t('formBuilder.modelSelector.acceptedFormats', 'Accepted formats:')}{' '}
              {field.acceptFormats.join(', ')}
            </p>
          )}
        </div>
      )}

      {/* Footer: compatibility note + conversion guide */}
      {(field.compatibilityNote || field.conversionGuideUrl) && (
        <div className="flex items-start justify-between gap-3 pt-1">
          {field.compatibilityNote && (
            <p className="flex items-start gap-1 text-caption text-foreground-subtle">
              <Info className="h-3 w-3 mt-0.5 shrink-0" />
              {field.compatibilityNote}
            </p>
          )}
          {field.conversionGuideUrl && (
            <a
              href={field.conversionGuideUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 text-caption text-primary-text hover:underline shrink-0"
            >
              {t('formBuilder.modelSelector.howToConvertYourModel', 'How to convert your model')}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}
    </div>
  )
}
