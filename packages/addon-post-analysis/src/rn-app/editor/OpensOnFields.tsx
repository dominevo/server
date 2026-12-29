/**
 * OpensOnFields — "Opens on": what an opened notification shows first (planning#1715), on an event rule
 * and on a timelapse. A choice that is not possible stays in the list, disabled, with its reason in place
 * of its line; a saved one that stopped being possible stays saved, and the line under the row says why it
 * is not honoured.
 *
 * `disabled` on a choice came to the viewer's `SelectRow` after the kit this app compiles against. A
 * viewer without it draws the choice like the others, with its reason; choosing it changes nothing.
 */
import { Section, SelectRow, type SelectOption } from '@dominevo/viewer-kit'
import { NOTIFICATION_OPENS_ON } from '@dominevo/types/client'
import type { NotificationOpensOn, OpensOnBlocks } from '@dominevo/types'
import { useNcT } from '../use-nc-t.js'
import { Hint } from './sections/SectionHint.js'

const TEXT = 'v2.nc.rules.editor.opensOn'

/** The first attachment is the ABSENCE of a choice: this word is the list's own, never saved. */
const FIRST = 'first'
type Choice = NotificationOpensOn | typeof FIRST
const CHOICES: readonly Choice[] = [FIRST, ...NOTIFICATION_OPENS_ON]

interface OpensOnOption extends SelectOption<Choice> {
  readonly disabled: boolean
}

export interface OpensOnFieldsProps {
  readonly value: NotificationOpensOn | undefined
  readonly blocks: OpensOnBlocks
  /** `undefined` = the first attachment: no choice is stored. */
  readonly onChange: (next: NotificationOpensOn | undefined) => void
  /** The heading over the row; absent where the row sits under another one. */
  readonly title?: string
}

export function OpensOnFields({
  value,
  blocks,
  onChange,
  title,
}: OpensOnFieldsProps): React.JSX.Element {
  const t = useNcT()
  const reasonOf = (choice: Choice | undefined): string | undefined => {
    const block = choice === undefined || choice === FIRST ? undefined : blocks[choice]
    return block === undefined ? undefined : t(`${TEXT}.reason.${block.reason}`)
  }
  const options = CHOICES.map((choice): OpensOnOption => {
    const reason = reasonOf(choice)
    return {
      value: choice,
      label: t(`${TEXT}.${choice}`),
      detail: reason ?? t(`${TEXT}.${choice}Line`),
      disabled: reason !== undefined,
    }
  })
  const lost = reasonOf(value)
  return (
    <Section {...(title === undefined ? {} : { title })}>
      <SelectRow<Choice>
        label={t(`${TEXT}.label`)}
        options={options}
        value={value ?? FIRST}
        onChange={(next) => {
          if (next === FIRST) onChange(undefined)
          else if (blocks[next] === undefined) onChange(next)
        }}
        last
      />
      {lost === undefined ? (
        <Hint text={t(`${TEXT}.help`)} last />
      ) : (
        <Hint text={t(`${TEXT}.warning`, { reason: lost })} tone="warning" last />
      )}
    </Section>
  )
}
