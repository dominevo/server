/**
 * Fixture page for the admin-ui ModelSelector (the `model-selector` config
 * field): a flat catalog, a catalog with a legacy and an unavailable entry,
 * and the empty catalog. Not an admin route: `ui:shots` mounts it for
 * `/model-selector-preview`. Invented data only.
 */
import i18n from '@admin/i18n'
import { bridgeUiText } from '@admin/i18n/ui-text-bridge'
import { ThemeProvider, UiTextProvider } from '@dominevo/ui-library'
import { type ReactElement, useState } from 'react'
import { ModelSelector } from '../../../../packages/addon-admin-ui/src/components/form-builder/ModelSelector'
import type {
  ConfigModelSelectorField,
  ModelCatalogEntry,
} from '../../../../packages/addon-admin-ui/src/types/config-ui'

function entry(id: string, name: string, over: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry {
  return {
    id,
    name,
    description: `${name}: a small invented model used only in this fixture page.`,
    inputSize: { width: 640, height: 640 },
    labels: [{ id: 'a' }, { id: 'b' }],
    formats: { onnx: { url: 'x', sizeMB: 12 }, openvino: { url: 'y', sizeMB: 14 } },
    ...over,
  } as ModelCatalogEntry
}

const CATALOG: ModelCatalogEntry[] = [
  entry('face-a', 'Face detector A'),
  entry('face-b', 'Face detector B', { inputSize: { width: 320, height: 320 } }),
  entry('face-old', 'Face detector (old)', { legacy: true }),
  entry('plate-a', 'Plate reader', { formats: undefined }),
]

function field(over: Partial<ConfigModelSelectorField>): ConfigModelSelectorField {
  return {
    type: 'model-selector',
    key: 'model',
    label: 'Model',
    ...over,
  } as ConfigModelSelectorField
}

function Cell({ title, children }: { title: string; children: ReactElement }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-caption uppercase tracking-wide text-foreground-subtle">{title}</span>
      {children}
    </div>
  )
}

export function ModelSelectorPreview(): ReactElement {
  const [value, setValue] = useState<unknown>('face-b')
  const [off, setOff] = useState<unknown>('face-a')
  return (
    <UiTextProvider t={bridgeUiText(i18n.t.bind(i18n))}>
      <ThemeProvider>
        <main className="min-h-dvh bg-background p-4 text-foreground">
          <h1 className="mb-4 text-title font-medium">Model selector</h1>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            <Cell title="catalog + custom path">
              <ModelSelector
                field={field({ catalog: CATALOG, compatibilityNote: 'ONNX or OpenVINO.' })}
                value={value}
                onChange={setValue}
              />
            </Cell>
            <Cell title="disabled">
              <ModelSelector
                field={field({ catalog: CATALOG, allowCustomPath: false })}
                value={off}
                onChange={setOff}
                disabled
              />
            </Cell>
            <Cell title="empty catalog">
              <ModelSelector field={field({ catalog: [] })} value="" onChange={() => undefined} />
            </Cell>
          </div>
        </main>
      </ThemeProvider>
    </UiTextProvider>
  )
}
