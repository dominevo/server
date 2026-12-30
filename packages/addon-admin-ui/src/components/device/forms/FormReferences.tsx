/** The lists of a change of form: what moves, what stays and what it may do from then on. */
import type { DeviceFormStay } from '@dominevo/types'
import { Badge, ErrorBox } from '@dominevo/ui-library'
import { TriangleAlert } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { asSentence, type FormRefusal, type ReferenceRow, referenceKey } from './device-form-model'
import type { FormNames } from './form-names'

export interface FormSectionProps {
  readonly title: string
  readonly hint?: string
  readonly testId: string
  readonly children: ReactNode
}

export function FormSection({ title, hint, testId, children }: FormSectionProps): ReactElement {
  return (
    <section data-testid={testId} className="space-y-1.5">
      <h3 className="text-xs font-semibold text-foreground">{title}</h3>
      {hint !== undefined && <p className="text-caption text-foreground-subtle">{hint}</p>}
      {children}
    </section>
  )
}

const LIST = 'divide-y divide-border rounded-md border border-border'

interface RowHeadProps {
  readonly row: Pick<ReferenceRow, 'kind' | 'owner' | 'label'>
  readonly names: FormNames
}

function RowHead({ row, names }: RowHeadProps): ReactElement {
  return (
    <p className="min-w-0 break-words text-xs text-foreground">
      <span className="font-medium">{names.refName(row)}</span>
      <span className="text-foreground-subtle">
        {' · '}
        {names.kindName(row.kind, row.owner)}
        {' · '}
        {names.addonName(row.owner)}
      </span>
    </p>
  )
}

export interface ReferenceListProps {
  readonly rows: readonly ReferenceRow[]
  readonly names: FormNames
}

export function ReferenceList({ rows, names }: ReferenceListProps): ReactElement {
  return (
    <ul className={LIST}>
      {rows.map((row) => (
        <li key={row.key} className="px-3 py-2">
          <RowHead row={row} names={names} />
        </li>
      ))}
    </ul>
  )
}

export interface StayListProps {
  readonly stays: readonly DeviceFormStay[]
  readonly names: FormNames
}

export function StayList({ stays, names }: StayListProps): ReactElement {
  const { t } = useTranslation()
  return (
    <ul className={LIST}>
      {stays.map((stay) => (
        <li
          key={referenceKey(stay)}
          data-risk={stay.risk ?? 'none'}
          className="space-y-1 px-3 py-2"
        >
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <RowHead row={stay} names={names} />
            {stay.risk !== null && (
              <Badge variant="warning" icon={<TriangleAlert aria-hidden />}>
                {t(`device.forms.risk.${stay.risk}`)}
              </Badge>
            )}
          </div>
          <p className="break-words text-caption text-foreground-subtle">
            {names.stayReason(stay.reason)}
            {stay.detail !== null && ` (${stay.detail})`}
          </p>
          <StayWarning stay={stay} names={names} />
        </li>
      ))}
    </ul>
  )
}

interface StayWarningProps {
  readonly stay: DeviceFormStay
  readonly names: FormNames
}

/** What the thing may do from then on, in the page's language; the hub's words where it named no risk. */
function StayWarning({ stay, names }: StayWarningProps): ReactElement | null {
  const { t } = useTranslation()
  const what = names.isSetting(stay.kind, stay.owner) ? 'setting' : 'thing'
  const words =
    stay.risk === null ? stay.warning : t(`device.forms.riskDetail.${what}.${stay.risk}`)
  if (words === null) return null
  return <p className="break-words text-caption text-foreground-muted">{words}</p>
}

export interface RefusalBoxProps {
  readonly title: string
  readonly refusals: readonly FormRefusal[]
  readonly names: FormNames
}

/** Why the hub does not make a change: each reason with its headline and the hub's own words. */
export function RefusalBox({ title, refusals, names }: RefusalBoxProps): ReactElement {
  const { t } = useTranslation()
  return (
    <ErrorBox
      title={title}
      message={
        <ul data-testid="device-form-refusals" className="space-y-1.5">
          {refusals.map((refusal) => (
            <li key={`${refusal.code}:${refusal.owner}:${refusal.detail}`}>
              {refusal.code !== null && (
                <p className="font-medium">
                  {t(`device.forms.refusal.${refusal.code}`, {
                    addon: names.addonName(refusal.owner ?? ''),
                  })}
                </p>
              )}
              <p>{asSentence(refusal.detail)}</p>
            </li>
          ))}
        </ul>
      }
    />
  )
}
