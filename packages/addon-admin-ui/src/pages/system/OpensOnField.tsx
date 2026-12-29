/**
 * "Opens on": what an opened notification shows first (planning#1715), on a rule
 * ({@link RuleOpensOnRow}) and on one destination ({@link DestinationOpensOnSelect}). A choice that
 * is not possible stays in the list, disabled, with its reason in place of its line; a saved one
 * that stopped being possible stays saved, with a warning under the field.
 */
import {
  type NcTargetAttachment,
  type NcTargetOverride,
  type NotificationOpensOn,
  NotificationOpensOnSchema,
} from '@dominevo/types'
import { Select, type SelectOption } from '@dominevo/ui-library'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  destinationOpensOnBlocks,
  type OpensOnBlock,
  type OpensOnBlocks,
  type OpensOnOfRule,
  type OpensOnRule,
  ruleOpensOnBlocks,
} from './opens-on-model'

/** The first attachment is the absence of a choice: this word is the list's own, never saved. */
const FIRST = 'first'
const INHERIT = ''

function reasonText(t: TFunction, block: OpensOnBlock): string {
  return block.reason === 'liveMany'
    ? t('system.notificationRules.opensOn.reason.liveMany', { count: block.count })
    : t(`system.notificationRules.opensOn.reason.${block.reason}`)
}

function warningText(t: TFunction, block: OpensOnBlock): string {
  return block.reason === 'liveMany'
    ? t('system.notificationRules.opensOn.warningMany', { count: block.count })
    : t('system.notificationRules.opensOn.warning', { reason: reasonText(t, block) })
}

/** The name of a choice. A word a later hub wrote is said to be unknown, never shown as another. */
function valueLabel(t: TFunction, value: NotificationOpensOn | null | undefined): string {
  if (value === undefined || value === null) return t('system.notificationRules.opensOn.first')
  return NotificationOpensOnSchema.safeParse(value).success
    ? t(`system.notificationRules.opensOn.${value}`)
    : t('system.notificationRules.opensOn.unknown')
}

function choices(
  t: TFunction,
  blocks: OpensOnBlocks,
  place: 'rule' | 'destination',
): readonly SelectOption[] {
  return NotificationOpensOnSchema.options.map((value) => {
    const block = blocks[value]
    const line =
      value === 'debug'
        ? t(`system.notificationRules.opensOn.debugLine.${place}`)
        : t(`system.notificationRules.opensOn.${value}Line`)
    return {
      value,
      label: valueLabel(t, value),
      detail: block === undefined ? line : reasonText(t, block),
      ...(block === undefined ? {} : { disabled: true }),
    }
  })
}

interface OpensOnSelectProps {
  readonly value: string
  readonly options: readonly SelectOption[]
  readonly block: OpensOnBlock | undefined
  readonly onChange: (value: string) => void
  readonly testId: string
}

function OpensOnSelect({ value, options, block, onChange, testId }: OpensOnSelectProps) {
  const { t } = useTranslation()
  return (
    <>
      <Select
        aria-label={t('system.notificationRules.opensOn.label')}
        value={value}
        placeholder={t('system.notificationRules.opensOn.unknown')}
        options={[...options]}
        onChange={(event) => onChange(event.target.value)}
        data-testid={testId}
      />
      <p className="mt-1 text-caption text-foreground-subtle">
        {t('system.notificationRules.opensOn.help')}
      </p>
      {block !== undefined && (
        <p className="mt-1 text-caption text-warning" data-testid={`${testId}-warning`}>
          {warningText(t, block)}
        </p>
      )}
    </>
  )
}

function parsed(raw: string): NotificationOpensOn | undefined {
  const known = NotificationOpensOnSchema.safeParse(raw)
  return known.success ? known.data : undefined
}

export interface RuleOpensOnRowProps {
  readonly value: NotificationOpensOn | undefined
  readonly rule: OpensOnRule
  /** At least one destination has its debug tools on. */
  readonly debugOn: boolean
  /** `undefined` = the first attachment: no choice is stored. */
  readonly onChange: (next: NotificationOpensOn | undefined) => void
  readonly testId: string
}

export function RuleOpensOnRow({ value, rule, debugOn, onChange, testId }: RuleOpensOnRowProps) {
  const { t } = useTranslation()
  const blocks = ruleOpensOnBlocks(rule, debugOn)
  return (
    <div>
      <label className="mb-1 block text-caption font-medium text-foreground">
        {t('system.notificationRules.opensOn.label')}
      </label>
      <OpensOnSelect
        value={value ?? FIRST}
        options={[
          {
            value: FIRST,
            label: valueLabel(t, undefined),
            detail: t('system.notificationRules.opensOn.firstLine'),
          },
          ...choices(t, blocks, 'rule'),
        ]}
        block={value === undefined ? undefined : blocks[value]}
        onChange={(raw) => onChange(parsed(raw))}
        testId={testId}
      />
    </div>
  )
}

export interface DestinationOpensOnSelectProps {
  readonly own: NcTargetOverride
  readonly ofRule: OpensOnOfRule
  /** False for a kind of rule that has no such choice of its own: there is nothing to follow. */
  readonly inherits: boolean
  /** The picture kinds its notifier can send; undefined = not described yet. */
  readonly takes: readonly NcTargetAttachment[] | undefined
  /** `undefined` = this destination says nothing of its own; `null` = the first attachment. */
  readonly onChange: (next: NotificationOpensOn | null | undefined) => void
  readonly testId: string
}

export function DestinationOpensOnSelect(props: DestinationOpensOnSelectProps) {
  const { t } = useTranslation()
  const { own, ofRule, inherits, onChange } = props
  const blocks = destinationOpensOnBlocks(ofRule.rule, own, props.takes)
  const value = own.opensOn
  const first: SelectOption = {
    value: FIRST,
    label: valueLabel(t, null),
    detail: t(
      inherits
        ? 'system.notificationRules.opensOn.firstLineDestination'
        : 'system.notificationRules.opensOn.firstLine',
    ),
  }
  const inherit: SelectOption = {
    value: INHERIT,
    label: t('system.notificationRules.opensOn.inherit', { value: valueLabel(t, ofRule.value) }),
  }
  return (
    <OpensOnSelect
      value={value === undefined && inherits ? INHERIT : (value ?? FIRST)}
      options={[...(inherits ? [inherit] : []), first, ...choices(t, blocks, 'destination')]}
      block={value === undefined || value === null ? undefined : blocks[value]}
      onChange={(raw) => onChange(raw === FIRST && inherits ? null : parsed(raw))}
      testId={props.testId}
    />
  )
}
