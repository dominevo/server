/** Why the hub does not make a change, or what it waits for: its codes, said in the reader's language. */
import type { DeviceFormCause, DeviceFormReason } from '@dominevo/types'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type { FormNames } from './form-names'

export interface ReasonTextProps {
  readonly reason: DeviceFormReason | DeviceFormCause
  readonly names: FormNames
}

/** One reason, and after it the words an addon answered with, as they came. */
export function ReasonText({ reason, names }: ReasonTextProps): ReactElement {
  const { t } = useTranslation()
  const thing = 'thing' in reason ? reason.thing : undefined
  const cause = 'cause' in reason ? reason.cause : undefined
  return (
    <>
      {t(`device.forms.reason.${reason.code}`, {
        addon: names.ownerName(reason.owner),
        part: 'part' in reason ? reason.part : undefined,
        thing: thing === undefined ? undefined : names.refName(thing),
      })}
      {reason.detail !== undefined && ` (${reason.detail})`}
      {cause !== undefined && (
        <>
          {' '}
          <ReasonText reason={cause} names={names} />
        </>
      )}
    </>
  )
}

export interface ReasonListProps {
  readonly reasons: readonly DeviceFormReason[]
  readonly names: FormNames
  readonly testId: string
}

export function ReasonList({ reasons, names, testId }: ReasonListProps): ReactElement {
  // The hub may say one thing twice: once is enough to read, and the text is the key.
  const said = new Map(reasons.map((reason) => [JSON.stringify(reason), reason]))
  return (
    <ul data-testid={testId} className="space-y-1.5">
      {[...said].map(([key, reason]) => (
        <li key={key} className="break-words">
          <ReasonText reason={reason} names={names} />
        </li>
      ))}
    </ul>
  )
}
