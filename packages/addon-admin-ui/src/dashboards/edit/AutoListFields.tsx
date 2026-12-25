/** The settings of an automatic list, with what it finds now above them. */
import {
  AUTO_LIST_BOUNDS,
  autoListSorts,
  type DeviceRule,
  readDeviceRule,
  type ResolvedWidget,
} from '@dominevo/types'
import type { DashboardWidget } from '@dominevo/types/client'
import { ErrorBox, FormField, Select } from '@dominevo/ui-library'
import { type ReactNode, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { AutoWidgetsContext } from '../data/auto-widgets'
import { PageTilesContext } from '../data/page-tiles'
import { AutoListBody } from '../widgets/AutoListWidget'
import { ruleName } from '../widgets/rule-texts'
import { ControlsHidden, PictureOnly } from '../widgets/TileCard'
import { type Config, draftRuleOf, sortOf, withRule } from './auto-draft'
import { PreviewBox } from './PreviewBox'
import { RuleFields } from './RuleFields'
import { type AutoPreview, useAutoPreview } from './use-auto-preview'

export interface AutoFieldsProps {
  readonly callerId: string
  readonly widget: DashboardWidget
  /** As chosen so far. */
  readonly config: Config
  readonly isAdmin: boolean
  readonly onChange: (config: Config) => void
  /** What the hub makes of `config`; `null` = not told yet. */
  readonly onAnswer: (answer: ResolvedWidget | null) => void
}

const LIMITS = [3, 5, 10, 20, AUTO_LIST_BOUNDS.limit]
const nothing = (): void => undefined

function ListPreview({ rule, preview }: { rule: DeviceRule; preview: AutoPreview }): ReactNode {
  const { t } = useTranslation()
  const { answer, auto, tiles } = preview
  const list = answer?.kind === 'list' ? answer : null
  return (
    <PreviewBox
      read={preview.read}
      heading={
        list && t('dashboards.auto.edit.finds', { count: list.matched, total: list.checked })
      }
    >
      {list && (
        <AutoWidgetsContext.Provider value={auto}>
          <PageTilesContext.Provider value={tiles}>
            <PictureOnly.Provider value={true}>
              <ControlsHidden.Provider value={true}>
                <div className="max-h-60 overflow-y-auto">
                  <AutoListBody
                    rule={rule}
                    answer={list}
                    rows={auto.rowsOf(list.widgetId)}
                    onPress={nothing}
                  />
                </div>
              </ControlsHidden.Provider>
            </PictureOnly.Provider>
          </PageTilesContext.Provider>
        </AutoWidgetsContext.Provider>
      )}
    </PreviewBox>
  )
}

export function AutoListFields(props: AutoFieldsProps): ReactNode {
  const { callerId, widget, config, isAdmin, onChange, onAnswer } = props
  const { t, i18n } = useTranslation()
  const preview = useAutoPreview(callerId, widget, config)
  const { answer } = preview
  useEffect(() => onAnswer(answer), [answer, onAnswer])
  const read = readDeviceRule(config['rule'])
  const rule = read.ok ? read.rule : draftRuleOf(config['rule'])
  if (rule === null) {
    return <ErrorBox variant="warning" message={t('dashboards.auto.notUnderstood')} />
  }
  const set = (key: string, value: unknown): void => onChange({ ...config, [key]: value })
  const limit = typeof config['limit'] === 'number' ? config['limit'] : LIMITS[2]
  const limits = [...new Set([...LIMITS, Number(limit)])].toSorted((a, b) => a - b)
  const labels = {
    sort: t('dashboards.auto.edit.sort'),
    limit: t('dashboards.auto.edit.most'),
    empty: t('dashboards.auto.edit.empty'),
  }
  return (
    <>
      {read.ok ? (
        <ListPreview rule={rule} preview={preview} />
      ) : (
        <ErrorBox
          variant="warning"
          message={t(
            rule.rooms?.ids.length === 0
              ? 'dashboards.auto.edit.noRoom'
              : 'dashboards.auto.edit.badRange',
          )}
        />
      )}
      {isAdmin ? (
        <RuleFields rule={rule} onChange={(next) => onChange(withRule(config, next))} />
      ) : (
        <p className="text-sm text-foreground">
          {ruleName(rule, { t, language: i18n.language })}
          <span className="block pt-0.5 text-xs text-foreground-muted">
            {t('dashboards.auto.edit.adminOnly')}
          </span>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={labels.sort}>
          <Select
            aria-label={labels.sort}
            value={sortOf(config, rule)}
            onChange={(event) => set('sort', event.target.value)}
            options={autoListSorts(rule.kind).map((id) => ({
              value: id,
              label: t(`dashboards.auto.edit.by.${id}`),
            }))}
          />
        </FormField>
        <FormField label={labels.limit}>
          <Select
            aria-label={labels.limit}
            value={String(limit)}
            onChange={(event) => set('limit', Number(event.target.value))}
            options={limits.map((count) => ({
              value: String(count),
              label: t('dashboards.auto.edit.rows', { count }),
            }))}
          />
        </FormField>
      </div>
      <FormField label={labels.empty} description={t('dashboards.auto.edit.emptyHelp')}>
        <Select
          aria-label={labels.empty}
          value={config['empty'] === 'hide' ? 'hide' : 'say'}
          onChange={(event) => set('empty', event.target.value)}
          options={(['say', 'hide'] as const).map((id) => ({
            value: id,
            label: t(`dashboards.auto.edit.whenEmpty.${id}`),
          }))}
        />
      </FormField>
    </>
  )
}
