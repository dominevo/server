/**
 * Add or edit one AI provider: an ACCOUNT (a cloud key) or a LOCAL MACHINE (a server the operator
 * runs, or a node hosting the model). The type picks the form: the catalog entry carries the
 * connection fields, and everything beyond the endpoint and key sits in a collapsed "Advanced".
 *
 * The key is a secret field: the wire never returns it (`hasKey` only), so an empty field keeps
 * the stored key and a typed one replaces it. The value of an extra header is a secret too: a stored
 * one is drawn as set, goes back untouched to be kept, and is replaced when typed. It belongs to
 * the name it was saved under (`ai-provider-headers.ts`): a header that needs a value and has none
 * is named and the dialog does not save. An online account also shows its terms
 * (`AiProviderTerms`), and a save sends only the ones changed here. Nothing is written until Save;
 * "Test connection" asks the stored provider, so it is offered on an existing one.
 */
import type { ConfigUISchema, LlmProvider, LlmProviderCatalogEntry } from '@dominevo/types'
import {
  browserTimeZone,
  Button,
  ConfigFormBuilder,
  ErrorBox,
  FormField,
  hubPath,
  Input,
  ItemFormDialog,
  OptionSelect,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  TestVerdictBanner,
  type TestVerdict,
} from '../../components/integrations/connection-test-verdict'
import { AiProviderIcon } from './AiProviderIcon'
import { AiProviderTerms } from './AiProviderTerms'
import { AI_ADDON_ID } from './ai-page.helpers'
import {
  followHeaderNames,
  headerRowsForForm,
  headersForSave,
  headersNeedingValue,
} from './ai-provider-headers'
import { PROVIDERS_KEY } from './ai-provider-queries'
import { termsAreWrong, termsOf, termsPatch } from './ai-provider-terms.helpers'
import { providerWidget } from './ai-provider-widgets'
import { verdictOfListing } from './ai-provider-verdict'

type Values = Record<string, unknown>

export interface AiProviderDialogProps {
  readonly catalog: readonly LlmProviderCatalogEntry[]
  /** `null` = a new provider. */
  readonly provider: LlmProvider | null
  readonly onClose: () => void
}

/** The advanced fields join the form as one collapsed accordion section each. */
function withAdvanced(entry: LlmProviderCatalogEntry, advancedTitle: string): ConfigUISchema {
  const advanced = entry.advancedSchema?.sections ?? []
  return {
    sections: [
      ...entry.connectionSchema.sections,
      ...advanced.map((section) => ({
        ...section,
        title: advancedTitle,
        style: 'accordion' as const,
        defaultCollapsed: true,
      })),
    ],
  }
}

/** The draft after any edit: the header rows follow their names (`ai-provider-headers.ts`). */
function withHeaderRows(values: Values): Values {
  return 'extraHeaders' in values
    ? { ...values, extraHeaders: followHeaderNames(values['extraHeaders']) }
    : values
}

function initialValues(entry: LlmProviderCatalogEntry, provider: LlmProvider | null): Values {
  const base: Values = entry.defaultBaseUrl !== undefined ? { baseUrl: entry.defaultBaseUrl } : {}
  // The wire carries a redaction marker where a key is stored: the field starts EMPTY (an empty key
  // keeps the stored one), never showing the marker as if it were the key.
  const { apiKey: _stored, ...config } = provider?.providerConfig ?? {}
  return {
    ...base,
    ...config,
    ...('extraHeaders' in config
      ? { extraHeaders: headerRowsForForm(config['extraHeaders']) }
      : {}),
  }
}

export function AiProviderDialog({
  catalog,
  provider,
  onClose,
}: AiProviderDialogProps): ReactElement {
  const { t } = useTranslation()
  const system = useSystem()
  const queryClient = useQueryClient()
  const [type, setType] = useState(provider?.providerType ?? '')
  const entry = catalog.find((e) => e.type === type)
  const [name, setName] = useState(provider?.name ?? '')
  const [values, setDraft] = useState<Values>(() =>
    entry === undefined ? {} : initialValues(entry, provider),
  )
  const [storedValues] = useState(values)
  const setValues = (next: Values): void => setDraft(withHeaderRows(next))
  const needValue = headersNeedingValue(
    values['extraHeaders'],
    provider?.providerConfig['extraHeaders'],
  )
  const [verdict, setVerdict] = useState<TestVerdict | null>(null)
  // The hub says whether a saved one is online; a new one is for sure only when it is a vendor's.
  const online = provider === null ? entry?.cloud === true : provider.online
  // A vendor's service stays online wherever it is dialed. Another server may be at home at its new
  // address, where the hub refuses such terms: there only what was changed is said.
  const moved = entry?.cloud === true && values !== storedValues
  const [storedTerms] = useState(() => termsOf(provider, browserTimeZone()))
  const [terms, setTerms] = useState(storedTerms)

  const schema = useMemo(
    () => (entry === undefined ? null : withAdvanced(entry, t('ai.advanced', 'Advanced'))),
    [entry, t],
  )

  const pickType = (next: string): void => {
    setType(next)
    const picked = catalog.find((e) => e.type === next)
    setValues(picked === undefined ? {} : initialValues(picked, null))
    if (name.trim().length === 0 && picked !== undefined) setName(picked.label)
  }

  const save = useMutation({
    mutationFn: () => {
      // An empty key keeps the stored one: it is left out of the request.
      const { apiKey, ...draft } = values
      const rest: Values =
        'extraHeaders' in draft
          ? { ...draft, extraHeaders: headersForSave(draft['extraHeaders']) }
          : draft
      const providerConfig: Values =
        typeof apiKey === 'string' && apiKey.length > 0 ? { ...rest, apiKey } : rest
      return system.trpcClient.llm.saveProvider.mutate({
        addonId: provider?.addonId ?? AI_ADDON_ID,
        ...(provider !== null ? { id: provider.id } : {}),
        providerType: type,
        name: name.trim(),
        providerConfig,
        ...(online ? termsPatch(storedTerms, terms, moved) : {}),
      })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: PROVIDERS_KEY })
      onClose()
    },
  })

  const test = useMutation({
    mutationFn: () => {
      // Only a saved provider can be tested (the button is not drawn otherwise).
      if (provider === null) return Promise.resolve(null)
      return system.trpcClient.llm.testProvider.mutate({
        addonId: provider.addonId,
        providerId: provider.id,
      })
    },
    onSuccess: (result) => {
      if (result !== null) setVerdict(verdictOfListing(result, t))
    },
  })

  const typeOptions = catalog.map((e) => ({
    value: e.type,
    label: e.cloud ? e.label : `${e.label} (${t('ai.localMachine', 'local')})`,
    iconUrl: hubPath(e.iconUrl),
  }))
  const widgets = (entry?.providerWidgets ?? []).filter((w) => w.placement === 'connection')

  return (
    <ItemFormDialog
      open
      onClose={onClose}
      title={
        provider === null
          ? t('ai.addProvider', 'Add provider')
          : t('ai.editProvider', 'Edit {{name}}', { name: provider.name })
      }
      error={save.isError ? save.error.message : null}
      testId="ai-provider-dialog"
      footer={
        <>
          {provider !== null && (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={test.isPending}
              onClick={() => {
                setVerdict(null)
                test.mutate()
              }}
            >
              {test.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {t('ai.testConnection', 'Test connection')}
            </Button>
          )}
          <Button
            size="sm"
            type="button"
            disabled={
              save.isPending ||
              entry === undefined ||
              name.trim().length === 0 ||
              needValue.length > 0 ||
              (online && termsAreWrong(terms))
            }
            onClick={() => save.mutate()}
          >
            {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {provider === null ? t('common.create', 'Create') : t('common.save', 'Save')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormField label={t('ai.providerType', 'Provider')}>
          <div className="flex items-center gap-2">
            {entry !== undefined && <AiProviderIcon iconUrl={entry.iconUrl} />}
            <div className="min-w-0 flex-1">
              <OptionSelect
                mode="single"
                singleDisplay="field"
                options={typeOptions}
                value={type}
                onChange={pickType}
                disabled={provider !== null}
                placeholder={t('ai.pickProviderType', 'Choose a provider')}
                testId="ai-provider-type"
              />
            </div>
          </div>
          {/* A server's kind says nothing of an address outside the house. */}
          {entry !== undefined && entry.cloud === online && (
            <p className="mt-1 text-xs text-foreground-subtle">
              {entry.cloud
                ? t('ai.accountHint', 'An account with a vendor: it needs an API key.')
                : t('ai.machineHint', 'A machine you run: no key is sent to a vendor.')}
            </p>
          )}
        </FormField>
        {entry !== undefined && (
          <>
            <FormField label={t('ai.providerName', 'Name')}>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label={t('ai.providerName', 'Name')}
              />
            </FormField>
            {schema !== null && (
              <ConfigFormBuilder schema={schema} values={values} onChange={setValues} />
            )}
            {needValue.map((header) => (
              <p key={header} className="text-xs text-warning" role="status">
                {t(
                  'ai.headerNeedsValue',
                  'Type a value for the header "{{header}}": a stored value is kept only under the name it was saved with.',
                  { header },
                )}
              </p>
            ))}
            {provider?.hasKey === true && (
              <p className="text-xs text-foreground-subtle">
                {t('ai.keyStored', 'A key is stored. Leave the key empty to keep it.')}
              </p>
            )}
            {provider?.keyLocked !== undefined && (
              <p className="text-xs text-warning">{provider.keyLocked}</p>
            )}
            {widgets.map(({ id }) => {
              const Widget = providerWidget(id)
              return Widget === null ? (
                <ErrorBox
                  key={id}
                  variant="warning"
                  message={t(
                    'ai.unknownWidget',
                    'This provider needs an editor part this build does not have ({{id}}).',
                    { id },
                  )}
                />
              ) : (
                <Widget
                  key={id}
                  providerConfig={values}
                  onProviderConfigChange={setValues}
                  model={{ id: '', supportsVision: false }}
                  onModelChange={() => undefined}
                />
              )
            })}
          </>
        )}
        {online && (
          <AiProviderTerms
            draft={terms}
            onDraft={setTerms}
            {...(provider !== null
              ? { stored: { draft: storedTerms, state: provider.quotaState } }
              : {})}
          />
        )}
        {verdict !== null && <TestVerdictBanner verdict={verdict} />}
      </div>
    </ItemFormDialog>
  )
}
