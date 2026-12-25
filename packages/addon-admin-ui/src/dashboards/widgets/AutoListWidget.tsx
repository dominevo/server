/** The devices a rule finds now. What did not answer is said: it is never "nothing". */
import { type DeviceRule, readDeviceRule, type ResolvedWidget } from '@dominevo/types'
import { CircleCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutoWidgets } from '../data/auto-widgets'
import type { AutoRow } from '../data/pressed-rows'
import { AutoListRow } from './AutoListRow'
import { answerOf, AutoState, NotAllRead } from './AutoState'
import { ListTile } from './ListTile'
import { allWellText, KIND_ICONS, ruleName } from './rule-texts'
import { type CoreWidgetProps, textSetting } from './widget-props'

type ListAnswer = Extract<ResolvedWidget, { kind: 'list' }>

function NothingFound({ rule, answer }: { rule: DeviceRule; answer: ListAnswer }): ReactNode {
  const { t } = useTranslation()
  const { checked, unread } = answer
  if (checked === 0) {
    return <p className="text-sm text-foreground-muted">{t('dashboards.auto.noDevice')}</p>
  }
  if (unread > 0) {
    return (
      <NotAllRead>
        <span className="text-sm text-foreground">
          {t('dashboards.auto.noneButUnread', { count: unread, total: checked })}
        </span>
      </NotAllRead>
    )
  }
  const well = allWellText(rule, t)
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm text-foreground">
      {well !== null && <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />}
      <span>{well ?? t('dashboards.auto.none')}</span>
      <span className="text-xs text-foreground-muted">
        {t('dashboards.auto.checked', { count: checked })}
      </span>
    </p>
  )
}

export interface AutoListBodyProps {
  readonly rule: DeviceRule
  readonly answer: ListAnswer
  readonly rows: readonly AutoRow[]
  readonly onPress: (deviceId: number, sent: boolean) => void
}

export function AutoListBody({ rule, answer, rows, onPress }: AutoListBodyProps): ReactNode {
  const { t } = useTranslation()
  const { matched, checked, unread } = answer
  if (rows.length === 0) return <NothingFound rule={rule} answer={answer} />
  const more = matched - answer.rows.length
  return (
    <>
      <ul>
        {rows.map((row) => (
          <AutoListRow
            key={row.deviceId}
            kind={rule.kind}
            row={row}
            number={answer}
            onPress={(sent) => onPress(row.deviceId, sent)}
          />
        ))}
      </ul>
      {more > 0 && (
        <p className="pt-1.5 text-xs text-foreground-muted">
          {t('dashboards.auto.more', { count: more })}
        </p>
      )}
      {unread > 0 && (
        <div className="pt-1.5">
          <NotAllRead>{t('dashboards.auto.unread', { count: unread, total: checked })}</NotAllRead>
        </div>
      )}
    </>
  )
}

export function AutoListWidget({ widget }: CoreWidgetProps): ReactNode {
  const { t, i18n } = useTranslation()
  const auto = useAutoWidgets()
  const read = auto.readOf(widget.id)
  const answer = answerOf(read, 'list')
  const parsed = readDeviceRule(widget.config['rule'])
  const title = textSetting(widget, 'title')
  if (!parsed.ok) {
    return <AutoState read={null} name={title ?? t('dashboards.widget.auto-list')} />
  }
  const { rule } = parsed
  const name = title ?? ruleName(rule, { t, language: i18n.language, unit: answer?.unit })
  if (answer === null) return <AutoState read={read.status === 'ok' ? null : read} name={name} />
  return (
    <ListTile icon={KIND_ICONS[rule.kind]} name={name} look={widget.look}>
      <AutoListBody
        rule={rule}
        answer={answer}
        rows={auto.rowsOf(widget.id)}
        onPress={(deviceId, sent) => auto.pressed(widget.id, deviceId, sent)}
      />
    </ListTile>
  )
}
