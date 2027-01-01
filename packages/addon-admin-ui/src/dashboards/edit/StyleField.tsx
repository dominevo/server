/** Which style a widget is drawn in. With one style there is nothing to choose, and no field. */
import { FormField, Skeleton, ViewSwitch } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { aboutOf, type StyleChoice } from '../model/style-about'
import type { StyleSubject } from '../model/style-sizes'

export type { StyleChoice }

export interface StyleFieldProps {
  /** `null` while they are not known. */
  readonly choices: readonly StyleChoice[] | null
  readonly value: StyleChoice | undefined
  /** What it is of: the same style is told in other words. `null` while that is not known. */
  readonly subject: StyleSubject | null
  readonly onChange: (choice: StyleChoice) => void
  /** Under what the style is. */
  readonly children?: ReactNode
}

export function StyleField(props: StyleFieldProps): ReactNode {
  const { choices, value, subject, onChange, children } = props
  const { t } = useTranslation()
  const label = t('dashboards.style.label')
  if (choices !== null && choices.length < 2) return children
  return (
    <div className="flex flex-col gap-2">
      <FormField label={label}>
        {choices === null ? (
          <Skeleton className="h-12 w-full" />
        ) : (
          <ViewSwitch
            ariaLabel={label}
            size="large"
            fill
            options={choices.map((id) => ({ id, label: t(`dashboards.style.name.${id}`) }))}
            value={value}
            onChange={onChange}
          />
        )}
      </FormField>
      <p className="text-sm text-foreground-muted" role="status">
        {choices === null || value === undefined
          ? t('dashboards.style.reading')
          : t(`dashboards.style.about.${aboutOf(value, subject)}`)}
      </p>
      {children}
    </div>
  )
}
