/**
 * The two choices that start every AI profile: WHICH provider it runs on (an account or a local
 * machine, drawn with its brand mark) and WHICH model. The form around it keeps name, temperature
 * and the collapsed Advanced section.
 *
 * Models come from `llm.listModels` for the chosen provider: the provider's own list when it can
 * be asked, else the built-in one (the line under the picker says which). Any other model id can
 * be typed ("Use ..."). A provider whose model is not a name (a managed local runtime, which loads
 * a file) draws its own model widget instead. Per-model defaults are applied by the server on
 * save, so this widget only tells the operator what the choice starts from.
 *
 * Nothing is written here: every edit joins the dialog's draft and travels with its Save.
 */
import type { LlmModelInfo, LlmProvider, LlmProviderCatalogEntry } from '@dominevo/types'
import { ErrorBox, FormField, hubPath, OptionSelect, useSystem } from '@dominevo/ui-library'
import { useMutation } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  entryOfType,
  useProviderCatalog,
  useProviders,
} from '../../pages/system/ai-provider-queries'
import { AiProviderIcon } from '../../pages/system/AiProviderIcon'
import { providerWidget } from '../../pages/system/ai-provider-widgets'
import { AI_ADDON_ID } from '../../pages/system/ai-page.helpers'
import type { KindWidgetProps } from './kind-widgets'

export const PROFILE_PROVIDER_MODEL_WIDGET_ID = 'ai/profile-provider-model'

/** The provider and the model are drawn here (the name is the dialog's own identity field). */
export function profileProviderModelOwnedKeys(): readonly string[] {
  return ['name', 'providerId', 'model']
}

function textOf(values: Readonly<Record<string, unknown>>, key: string): string {
  const v = values[key]
  return typeof v === 'string' ? v : ''
}

/** One short line of what a model starts from, for the hint under the picker. */
export function describeDefaults(
  info: LlmModelInfo | undefined,
  t: (key: string, fallback: string, vars?: Record<string, unknown>) => string,
): string | null {
  const d = info?.defaults
  if (d === undefined) return null
  const parts: string[] = []
  if (d.maxTokens !== undefined) {
    parts.push(t('ai.defaultMaxTokens', 'max {{n}} tokens', { n: d.maxTokens }))
  }
  if (d.reasoningEffort !== undefined) {
    parts.push(
      t('ai.defaultReasoning', 'reasoning {{level}}', {
        level: d.reasoningEffort,
      }),
    )
  }
  if (d.contextLength !== undefined) {
    parts.push(t('ai.defaultContext', 'context {{n}}', { n: d.contextLength }))
  }
  return parts.length === 0
    ? null
    : t('ai.startsFrom', 'Starts from: {{what}}', { what: parts.join(', ') })
}

export function ProfileProviderModelWidget({
  values,
  onValuesChange,
}: KindWidgetProps): ReactElement {
  const { t } = useTranslation()
  const system = useSystem()
  const catalog = useProviderCatalog()
  const providers = useProviders()

  const providerId = textOf(values, 'providerId')
  const model = textOf(values, 'model')
  const provider: LlmProvider | undefined = providers.data?.find((p) => p.id === providerId)
  const entry: LlmProviderCatalogEntry | undefined =
    provider === undefined ? undefined : entryOfType(catalog.data, provider.providerType)

  const listing = useMutation({
    mutationFn: (id: string) =>
      system.trpcClient.llm.listModels.mutate({
        addonId: AI_ADDON_ID,
        providerId: id,
      }),
  })
  const { mutate: listModels } = listing
  const modelWidgetId = entry?.providerWidgets?.find((w) => w.placement === 'model')?.id
  const ModelWidget = modelWidgetId === undefined ? null : providerWidget(modelWidgetId)
  // A provider whose model part this build lacks falls back to the model list.
  const listsModels = entry !== undefined && ModelWidget === null
  useEffect(() => {
    if (providerId !== '' && listsModels) listModels(providerId)
  }, [providerId, listsModels, listModels])

  const providerOptions = useMemo(
    () =>
      (providers.data ?? []).map((p) => {
        const e = entryOfType(catalog.data, p.providerType)
        return {
          value: p.id,
          label: e === undefined ? p.name : `${p.name} · ${e.label}`,
          ...(e !== undefined ? { iconUrl: hubPath(e.iconUrl) } : {}),
        }
      }),
    [providers.data, catalog.data],
  )

  const listed: readonly LlmModelInfo[] = listing.data?.ok === true ? listing.data.models : []
  const refused = listing.data?.ok === false ? listing.data.message : null
  const picked = listed.find((m) => m.id === model)

  const pickProvider = (id: string): void => {
    onValuesChange({ ...values, providerId: id, model: '' })
  }
  const pickModel = (id: string): void => {
    const info = listed.find((m) => m.id === id)
    onValuesChange({
      ...values,
      model: id,
      ...(entry?.visionEditable === true && info?.features?.vision !== undefined
        ? { supportsVision: info.features.vision }
        : {}),
    })
  }

  if (providers.isSuccess && providers.data.length === 0) {
    return (
      <ErrorBox
        variant="warning"
        message={t(
          'ai.noProviderForProfile',
          'Add a provider first (Providers tab): a profile runs on one.',
        )}
      />
    )
  }

  const nodeId = provider === undefined ? '' : textOf(provider.providerConfig, 'nodeId')

  return (
    <div className="space-y-3" data-testid="ai-profile-provider-model">
      <FormField label={t('ai.profileProvider', 'Provider')}>
        <div className="flex items-center gap-2">
          {entry !== undefined && <AiProviderIcon iconUrl={entry.iconUrl} />}
          <div className="min-w-0 flex-1">
            <OptionSelect
              mode="single"
              singleDisplay="field"
              options={providerOptions}
              value={providerId}
              onChange={pickProvider}
              placeholder={t('ai.pickProvider', 'Choose a provider')}
              testId="ai-profile-provider"
            />
          </div>
        </div>
      </FormField>
      {provider !== undefined && ModelWidget !== null && (
        <ModelWidget
          providerConfig={{
            ...(nodeId !== '' ? { nodeId } : {}),
            ...(typeof values.modelRef === 'object' && values.modelRef !== null
              ? { model: values.modelRef }
              : {}),
          }}
          onProviderConfigChange={(next) => {
            if (next.model !== undefined) onValuesChange({ ...values, modelRef: next.model })
          }}
          model={{ id: model, supportsVision: values.supportsVision === true }}
          onModelChange={(next) =>
            onValuesChange({
              ...values,
              model: next.id,
              supportsVision: next.supportsVision,
            })
          }
        />
      )}
      {provider !== undefined && modelWidgetId !== undefined && ModelWidget === null && (
        <ErrorBox
          variant="warning"
          message={t(
            'ai.unknownWidget',
            'This provider needs an editor part this build does not have ({{id}}).',
            { id: modelWidgetId },
          )}
        />
      )}
      {provider !== undefined && ModelWidget === null && (
        <FormField label={t('ai.model', 'Model')}>
          <OptionSelect
            mode="single"
            singleDisplay="field"
            creatable
            options={listed.map((m) => ({
              value: m.id,
              label: m.label ?? m.id,
            }))}
            value={model}
            onChange={pickModel}
            placeholder={t('ai.pickModel', 'Choose a model or type its id')}
            testId="ai-profile-model"
          />
          <p className="mt-1 flex items-center gap-1.5 text-xs text-foreground-subtle">
            {listing.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
            {listing.data?.ok === true &&
              (listing.data.source === 'catalog'
                ? t('ai.sourceCatalog', 'Built-in model list (the provider was not asked).')
                : t('ai.sourceLive', 'Models listed by the provider.'))}
            {describeDefaults(picked, t)}
          </p>
          {refused !== null && <p className="mt-1 text-xs text-danger">{refused}</p>}
          {listing.isError && <p className="mt-1 text-xs text-danger">{listing.error.message}</p>}
        </FormField>
      )}
    </div>
  )
}
