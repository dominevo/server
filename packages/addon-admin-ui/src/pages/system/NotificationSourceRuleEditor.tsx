/**
 * Create or edit a rule an app offers. The form is the app's own, drawn by the shared form builder;
 * this dialog adds only what every rule has: the kind, a name, on/off, a test and Save.
 */
import type { AppRule, KeepInFrontMin, RuleChangeResult } from '@dominevo/types'
import {
  Button,
  ConfigFormBuilder,
  ErrorBox,
  Input,
  ItemFormDialog,
  Select,
  useSystem,
} from '@dominevo/ui-library'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AppWindow, Loader2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ADMIN_FORM_PROPS } from '../../components/form-builder/admin-form-props'
import { KeepInFrontField } from './KeepInFrontField'
import { DigestSwitchField } from './notification-digest-fields'
import {
  APP_RULES_QUERY_KEY,
  changedConfig,
  creatableKinds,
  currentLocale,
  drawableForm,
  kindOf,
  partialLabels,
  rebasedConfig,
  refusalOf,
} from './source-rules.helpers'

export interface NotificationSourceRuleEditorProps {
  /** `null` = a new rule. */
  readonly rule: AppRule | null
  readonly onSaved: () => void
  readonly onCancel: () => void
}

interface Draft {
  readonly name?: string
  readonly enabled?: boolean
  readonly keepInFrontMin?: KeepInFrontMin
  readonly config?: Readonly<Record<string, unknown>>
}

const NOTHING: Readonly<Record<string, unknown>> = {}

export function NotificationSourceRuleEditor({
  rule,
  onSaved,
  onCancel,
}: NotificationSourceRuleEditorProps) {
  const { t } = useTranslation()
  const system = useSystem()
  const locale = currentLocale()
  const ownerUserId = rule?.ownerUserId ?? undefined
  /** The stored rule the draft is over; a newer one after a conflict. */
  const [base, setBase] = useState<AppRule | null>(rule)
  const [kindKey, setKindKey] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({})
  const [tested, setTested] = useState(false)

  const sourcesQuery = useQuery({
    queryKey: [...APP_RULES_QUERY_KEY, 'sources', locale, ownerUserId ?? null],
    queryFn: () =>
      system.trpcClient.appRules.listSources.query({
        locale,
        ...(ownerUserId !== undefined ? { ownerUserId } : {}),
      }),
  })
  const sources = sourcesQuery.data?.sources ?? []
  const targetOptions = sourcesQuery.data?.targetOptions ?? null
  const creatable = creatableKinds(sources)
  const picked = creatable.find((entry) => entry.key === kindKey) ?? creatable[0]
  const addonId = base?.addonId ?? picked?.addonId
  const kind = base === null ? picked?.kind : kindOf(sources, base.addonId, base.kindId)

  const stored = base?.config ?? kind?.defaults ?? NOTHING
  const config = draft.config ?? stored
  const name = draft.name ?? base?.name ?? ''
  const enabled = draft.enabled ?? base?.enabled ?? true
  const explained = kind?.help ?? kind?.description
  const named = kind?.cardinality === 'many'

  const form = useMemo(
    () =>
      kind === undefined
        ? null
        : drawableForm({ form: kind.form, config, targetOptions, rule: base }),
    [kind, config, targetOptions, base],
  )

  const patch = (next: Draft): void => {
    setTested(false)
    setDraft((previous) => ({ ...previous, ...next }))
  }

  const showResult = (result: RuleChangeResult): void => {
    if (result.status === 'invalid') {
      const drawn = new Set([
        ...(kind?.form.sections.flatMap((section) => section.fields.map((field) => field.key)) ??
          []),
        ...(named ? ['name'] : []),
      ])
      setFieldErrors(
        Object.fromEntries(
          result.issues
            .filter((issue) => drawn.has(issue.path))
            .map((issue) => [issue.path, issue.message]),
        ),
      )
      const elsewhere = result.issues.filter((issue) => !drawn.has(issue.path))
      setError(
        elsewhere.length > 0
          ? elsewhere.map((issue) => issue.message).join(' ')
          : t('system.sourceRules.checkFields'),
      )
      return
    }
    if (result.status === 'conflict' && base !== null) {
      // Absent in the newer rule means not known: what was known of the older one is dropped.
      setBase({ ...base, knownTargets: undefined, ...result.rule })
      setDraft((previous) => ({
        ...previous,
        config: rebasedConfig(result.rule.config, changedConfig(stored, config)),
      }))
    }
    setError(refusalOf(result))
  }

  const begin = (): void => {
    setError(null)
    setFieldErrors({})
    setTested(false)
  }

  const save = useMutation({
    mutationFn: (): Promise<RuleChangeResult> => {
      if (kind === undefined || addonId === undefined) {
        throw new Error(t('system.sourceRules.formUnread'))
      }
      return system.trpcClient.appRules.save.mutate({
        addonId,
        kindId: kind.kindId,
        ...(base !== null ? { id: base.id, ifRev: base.rev } : {}),
        name,
        enabled,
        ...(draft.keepInFrontMin !== undefined
          ? { delivery: { keepInFrontMin: draft.keepInFrontMin } }
          : {}),
        config: changedConfig(stored, config),
        locale,
      })
    },
    onMutate: begin,
    onSuccess: (result) => {
      if (refusalOf(result) === null) onSaved()
      else showResult(result)
    },
    onError: (cause) => setError(cause.message),
  })

  const test = useMutation({
    mutationFn: (): Promise<RuleChangeResult> => {
      if (kind === undefined || addonId === undefined) {
        throw new Error(t('system.sourceRules.formUnread'))
      }
      return system.trpcClient.appRules.test.mutate({
        addonId,
        kindId: kind.kindId,
        ...(ownerUserId !== undefined ? { ownerUserId } : {}),
        config: rebasedConfig(config, NOTHING),
        locale,
      })
    },
    onMutate: begin,
    onSuccess: (result) => {
      if (refusalOf(result) === null) setTested(true)
      else showResult(result)
    },
    onError: (cause) => setError(cause.message),
  })

  const busy = save.isPending || test.isPending
  const unavailable = sources
    .filter((source) => source.status === 'unavailable')
    .map((source) => source.addonId)
  const partial = partialLabels(sources)

  return (
    <ItemFormDialog
      open
      onClose={onCancel}
      width="lg"
      icon={AppWindow}
      title={
        base === null ? t('system.sourceRules.newTitle') : named ? name : (kind?.label ?? base.name)
      }
      error={error}
      testId="source-rule-editor"
      footer={
        <>
          {kind?.canTest === true && (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => test.mutate()}
              data-testid="source-rule-test"
            >
              {t('system.sourceRules.sendTest')}
            </Button>
          )}
          <Button
            size="sm"
            type="button"
            disabled={busy || kind === undefined}
            onClick={() => save.mutate()}
            data-testid="source-rule-save"
          >
            {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t('common.save')}
          </Button>
        </>
      }
    >
      {sourcesQuery.isPending && <Loader2 className="h-5 w-5 animate-spin text-primary-text" />}
      {sourcesQuery.isError && (
        <ErrorBox
          title={t('system.sourceRules.formUnread')}
          message={sourcesQuery.error.message}
          onRetry={() => void sourcesQuery.refetch()}
        />
      )}
      {sourcesQuery.isSuccess && kind === undefined && (
        <ErrorBox
          title={t('system.sourceRules.formUnread')}
          message={
            unavailable.length > 0
              ? t('system.sourceRules.unavailable', { addons: unavailable.join(', ') })
              : [...partial, t('system.sourceRules.noKind')].join(' · ')
          }
          onRetry={() => void sourcesQuery.refetch()}
        />
      )}
      {tested && (
        <p className="text-caption text-success" role="status">
          {t('system.sourceRules.testSent')}
        </p>
      )}
      {base === null && creatable.length > 1 && picked !== undefined && (
        <label className="block text-sm">
          {t('system.sourceRules.kind')}
          <Select
            className="mt-1"
            value={picked.key}
            options={creatable.map((entry) => ({ value: entry.key, label: entry.kind.label }))}
            onChange={(event) => {
              setKindKey(event.target.value)
              setDraft(({ name: typed, enabled: on, keepInFrontMin }) => ({
                ...(typed !== undefined ? { name: typed } : {}),
                ...(on !== undefined ? { enabled: on } : {}),
                ...(keepInFrontMin !== undefined ? { keepInFrontMin } : {}),
              }))
            }}
            data-testid="source-rule-kind"
          />
        </label>
      )}
      {kind !== undefined && form !== null && (
        <>
          {explained !== undefined && (
            <p className="text-caption text-foreground-subtle">{explained}</p>
          )}
          {named && (
            <label className="block text-sm">
              {t('system.sourceRules.name')}
              <Input
                className="mt-1"
                value={name}
                onChange={(event) => patch({ name: event.target.value })}
                data-testid="source-rule-name"
              />
              {fieldErrors['name'] !== undefined && (
                <span className="text-caption text-danger">{fieldErrors['name']}</span>
              )}
            </label>
          )}
          <DigestSwitchField
            label={t('system.sourceRules.enabled')}
            checked={enabled}
            onChange={(next) => patch({ enabled: next })}
          />
          {kind.defaultDelivery !== undefined && (
            <KeepInFrontField
              value={draft.keepInFrontMin ?? base?.delivery?.keepInFrontMin}
              defaultMin={kind.defaultDelivery.keepInFrontMin}
              onChange={(keepInFrontMin) => patch({ keepInFrontMin })}
            />
          )}
          <ConfigFormBuilder
            {...ADMIN_FORM_PROPS}
            schema={form}
            values={{ ...config }}
            onChange={(next) => patch({ config: next })}
            disabled={busy}
            fieldErrors={fieldErrors}
          />
        </>
      )}
    </ItemFormDialog>
  )
}
