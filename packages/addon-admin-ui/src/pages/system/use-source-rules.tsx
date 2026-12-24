/**
 * The rules the apps offer, as the Rules page hosts them: the list, the switch, the delete, the
 * editor, and a notice naming every app whose rules could not be read (never "no rules").
 */
import type { AppRuleList, AppRuleSource, RuleChangeResult } from '@dominevo/types'
import { ErrorBox, pushToast, useSystem } from '@dominevo/ui-library'
import { useMutation, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  isEditableSourceRule,
  type SourceRuleColumnsDeps,
} from './notification-source-rule-columns'
import { NC_ADDON_ID } from './notification-texts.helpers'
import { NotificationSourceRuleEditor } from './NotificationSourceRuleEditor'
import {
  APP_RULES_QUERY_KEY,
  currentLocale,
  mergeSourceRules,
  NC_DELETE_CALENDAR_EVENTS_RULE_ACTION,
  NC_LIST_CALENDAR_EVENTS_RULES_ACTION,
  parseDigestsLeftHere,
  partialLabels,
  refusalOf,
  type SourceRuleView,
  viewOfAppRule,
} from './source-rules.helpers'

type EditorState =
  | { readonly mode: 'closed' }
  | { readonly mode: 'open'; readonly view: SourceRuleView | null }

interface AppRulesAnswer {
  readonly list: AppRuleList
  readonly sources: readonly AppRuleSource[]
}

export interface SourceRulesHost {
  readonly rules: readonly SourceRuleView[]
  readonly loading: boolean
  /** Some rules could not be read, so an empty list does not mean "no rules". */
  readonly failed: boolean
  readonly columnDeps: SourceRuleColumnsDeps
  readonly open: (view: SourceRuleView) => void
  readonly create: () => void
  /** What could not be read. */
  readonly readNotices: ReactNode
  /** What could not be changed. */
  readonly changeNotices: ReactNode
  readonly overlays: ReactNode
}

function assertDone(result: RuleChangeResult): void {
  const refusal = refusalOf(result)
  if (refusal !== null) throw new Error(refusal)
}

export function useSourceRules(targetNameById: ReadonlyMap<string, string>): SourceRulesHost {
  const { t } = useTranslation()
  const system = useSystem()
  const locale = currentLocale()
  const [editor, setEditor] = useState<EditorState>({ mode: 'closed' })

  const appRulesQuery = useQuery({
    queryKey: [...APP_RULES_QUERY_KEY, 'list', locale],
    queryFn: async (): Promise<AppRulesAnswer> => {
      const [list, { sources }] = await Promise.all([
        system.trpcClient.appRules.list.query({ locale }),
        system.trpcClient.appRules.listSources.query({ locale }),
      ])
      return { list, sources }
    },
  })
  /** The calendar digests that did not move to the calendars; goes with the action, one release on. */
  const leftHereQuery = useQuery({
    queryKey: [...APP_RULES_QUERY_KEY, 'left-here', locale],
    queryFn: async (): Promise<readonly SourceRuleView[] | null> =>
      parseDigestsLeftHere(
        await system.trpcClient.addons.custom.mutate({
          addonId: NC_ADDON_ID,
          action: NC_LIST_CALENDAR_EVENTS_RULES_ACTION,
          input: {},
        }),
      ),
  })
  const refetch = (): void => {
    void appRulesQuery.refetch()
    void leftHereQuery.refetch()
  }

  const toggle = useMutation({
    mutationFn: async (vars: { readonly view: SourceRuleView; readonly enabled: boolean }) =>
      assertDone(
        await system.trpcClient.appRules.setEnabled.mutate({
          addonId: vars.view.addonId,
          id: vars.view.id,
          enabled: vars.enabled,
          locale,
        }),
      ),
    onSettled: refetch,
  })
  const remove = useMutation({
    mutationFn: async (view: SourceRuleView) => {
      if (view.rule === null) {
        await system.trpcClient.addons.custom.mutate({
          addonId: NC_ADDON_ID,
          action: NC_DELETE_CALENDAR_EVENTS_RULE_ACTION,
          input: { ruleId: view.id },
        })
        return
      }
      assertDone(
        await system.trpcClient.appRules.delete.mutate({
          addonId: view.addonId,
          id: view.id,
          locale,
        }),
      )
    },
    // The row keeps the reason only as its title, which a phone cannot show.
    onError: (error, view) =>
      pushToast({
        title: t('system.sourceRules.deleteFailed', { name: view.name }),
        message: error.message,
        severity: 'critical',
      }),
    onSettled: refetch,
  })

  const answer = appRulesQuery.data
  const rules = mergeSourceRules(
    (answer?.list.rules ?? []).map((rule) => viewOfAppRule(rule, answer?.sources ?? [])),
    leftHereQuery.data ?? [],
  )
  const unavailable = (answer?.list.sources ?? [])
    .filter((source) => source.status === 'unavailable')
    .map((source) => source.addonId)
  const partial = partialLabels(answer?.list.sources ?? [])
  const leftHereFailed = leftHereQuery.isError || leftHereQuery.data === null

  const open = (view: SourceRuleView): void => {
    if (isEditableSourceRule(view)) setEditor({ mode: 'open', view })
  }
  const close = (): void => setEditor({ mode: 'closed' })

  return {
    rules,
    loading: appRulesQuery.isLoading || leftHereQuery.isLoading,
    failed: appRulesQuery.isError || leftHereFailed || unavailable.length > 0 || partial.length > 0,
    columnDeps: {
      targetNameById,
      nowMs: Date.now(),
      onToggle: (view, enabled) => toggle.mutate({ view, enabled }),
      onOpen: open,
      onDelete: (view) => remove.mutateAsync(view),
    },
    open,
    create: () => setEditor({ mode: 'open', view: null }),
    readNotices: (
      <>
        {appRulesQuery.isError && (
          <ErrorBox
            title={t('system.sourceRules.unreadTitle')}
            message={appRulesQuery.error.message}
            onRetry={refetch}
          />
        )}
        {unavailable.length > 0 && (
          <ErrorBox
            title={t('system.sourceRules.unreadTitle')}
            message={t('system.sourceRules.unavailable', { addons: unavailable.join(', ') })}
            onRetry={refetch}
          />
        )}
        {partial.length > 0 && (
          <ErrorBox
            title={t('system.sourceRules.unreadTitle')}
            message={partial.join(' · ')}
            onRetry={refetch}
          />
        )}
        {leftHereFailed && (
          <ErrorBox
            title={t('system.sourceRules.leftHereUnreadTitle')}
            message={t('system.notificationProducerRules.unreadableMessage')}
            onRetry={refetch}
          />
        )}
      </>
    ),
    changeNotices: (
      <>
        {toggle.isError && (
          <ErrorBox title={t('system.sourceRules.couldNotChange')} message={toggle.error.message} />
        )}
      </>
    ),
    overlays:
      editor.mode === 'open' ? (
        <NotificationSourceRuleEditor
          rule={editor.view?.rule ?? null}
          onCancel={close}
          onSaved={() => {
            close()
            refetch()
          }}
        />
      ) : null,
  }
}
