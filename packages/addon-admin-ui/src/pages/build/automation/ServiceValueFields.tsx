/**
 * A comparison with a value of a service: which service, which of its items, which value, how it is
 * compared and with what. Every choice and every word is the service's own declaration, so a service
 * that arrives tomorrow is edited here with no change (planning#1662).
 *
 * What cannot be asked is said and the stored comparison is kept as it is; only a pick changes it.
 */
import type { ServiceItemsAnswer } from '@dominevo/types'
import { Select } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PickerLabel } from './FieldPicker'
import { operatorLabel } from './recipe-parts'
import { ServiceArgField } from './ServiceArgField'
import { ServiceExpectedInput } from './ServiceExpectedInput'
import { ServiceIsLine } from './ServiceIsLine'
import { ServiceReadingLine } from './ServiceReadingLine'
import { useServiceCatalog, useServiceItems } from './service-catalog'
import {
  type Asked,
  isAskable,
  itemsFor,
  type ServiceComparisonDraft,
  serviceOperators,
  serviceTrouble,
  withService,
  withServiceArg,
  withServiceItem,
  withServiceOperator,
  withServiceValue,
} from './service-value-model'

const ALL_ITEMS = '\u0000all'

interface Choice {
  readonly value: string
  readonly label: string
}

/** The choices, and the stored one when it is not among them: by its id, there is no name for it. */
function withStored(
  choices: readonly Choice[],
  stored: string | undefined,
  label = stored ?? '',
): Choice[] {
  const missing =
    stored !== undefined && stored !== '' && !choices.some(({ value }) => value === stored)
  return missing ? [...choices, { value: stored, label }] : [...choices]
}

const capitalised = (text: string): string => text.charAt(0).toLocaleUpperCase() + text.slice(1)

interface LabelledProps {
  readonly label: string
  readonly children: ReactNode
}

function Labelled({ label, children }: LabelledProps) {
  return (
    <div className="min-w-[8rem]">
      <PickerLabel>{label}</PickerLabel>
      {children}
    </div>
  )
}

export interface ServiceValueFieldsProps {
  readonly draft: ServiceComparisonDraft
  /** Whose items may be named: the house's alone, or also the ones of the person editing. */
  readonly readsAs: 'house' | 'me'
  readonly onChange: (next: ServiceComparisonDraft) => void
  /** What the place it is used in adds to the comparison, at the end of its row. */
  readonly children?: ReactNode
}

export function ServiceValueFields({
  draft,
  readsAs,
  onChange,
  children,
}: ServiceValueFieldsProps) {
  const { t } = useTranslation()
  const { ref } = draft
  const catalog = useServiceCatalog()
  const service = catalog?.services.find(({ id }) => id === ref.service)
  const hasItems = service !== undefined && service.itemNoun !== null
  const itemsAnswer: Asked<ServiceItemsAnswer> = useServiceItems(ref.service, hasItems)
  const items = itemsAnswer ? itemsFor(itemsAnswer, readsAs) : itemsAnswer
  const itemsPending = hasItems && items === undefined
  const trouble = serviceTrouble(draft, catalog, items)
  const declared = service?.values.find(({ id }) => id === ref.value)
  const editable = declared !== undefined && trouble !== 'args-gone'

  if (catalog === undefined) {
    return <p className="text-xs text-foreground-subtle">{t('automation.serviceIs.loading')}</p>
  }
  return (
    <div className="flex w-full flex-col gap-2" data-testid="service-value-fields">
      <div className="flex flex-wrap items-end gap-2">
        {catalog !== null && catalog.services.length > 0 && (
          <Labelled label={t('automation.serviceIs.service')}>
            <Select
              aria-label={t('automation.serviceIs.service')}
              value={ref.service}
              placeholder={t('automation.serviceIs.chooseService')}
              options={withStored(
                catalog.services.map(({ id, name }) => ({ value: id, label: name })),
                ref.service,
              )}
              onChange={(e) => onChange(withService(e.target.value))}
            />
          </Labelled>
        )}
        {service !== undefined && service.itemNoun !== null && (
          <Labelled label={capitalised(service.itemNoun)}>
            <Select
              aria-label={capitalised(service.itemNoun)}
              value={ref.item ?? (service.allItems ? ALL_ITEMS : '')}
              placeholder={t('automation.serviceIs.choose')}
              disabled={itemsPending}
              options={withStored(
                [
                  ...(service.allItems
                    ? [{ value: ALL_ITEMS, label: t('automation.serviceIs.allItems') }]
                    : []),
                  ...(items ?? []).map(({ id, name }) => ({ value: id, label: name ?? id })),
                ],
                ref.item,
                itemsPending ? t('automation.serviceIs.loading') : ref.item,
              )}
              onChange={(e) =>
                onChange(
                  withServiceItem(draft, e.target.value === ALL_ITEMS ? undefined : e.target.value),
                )
              }
            />
          </Labelled>
        )}
        {service !== undefined && (
          <Labelled label={t('automation.serviceIs.value')}>
            <Select
              aria-label={t('automation.serviceIs.value')}
              value={trouble === 'args-gone' ? '' : ref.value}
              placeholder={t('automation.serviceIs.chooseValue')}
              options={withStored(
                service.values.map(({ id, label }) => ({ value: id, label })),
                ref.value,
              )}
              onChange={(e) => {
                const picked = service.values.find(({ id }) => id === e.target.value)
                if (picked !== undefined) onChange(withServiceValue(draft, picked))
              }}
            />
          </Labelled>
        )}
        {editable &&
          declared.args.map((arg) => (
            <ServiceArgField
              key={arg.key}
              arg={arg}
              value={ref.args?.[arg.key]}
              onChange={(next) => onChange(withServiceArg(draft, arg.key, next))}
            />
          ))}
        {editable && (
          <>
            <Labelled label={t('automation.serviceIs.comparison')}>
              <Select
                aria-label={t('automation.serviceIs.comparison')}
                value={draft.operator}
                options={serviceOperators(declared, draft.operator).map((operator) => ({
                  value: operator,
                  label: operatorLabel(operator),
                }))}
                onChange={(e) => {
                  const picked = serviceOperators(declared, draft.operator).find(
                    (operator) => operator === e.target.value,
                  )
                  if (picked !== undefined) onChange(withServiceOperator(draft, picked, declared))
                }}
              />
            </Labelled>
            <Labelled
              label={
                draft.operator === 'in' && declared.unit
                  ? `${t('automation.serviceIs.expected')} (${declared.unit})`
                  : t('automation.serviceIs.expected')
              }
            >
              <ServiceExpectedInput
                key={`${ref.service}/${ref.value}/${draft.operator}`}
                draft={draft}
                declared={declared}
                label={t('automation.serviceIs.expected')}
                onChange={onChange}
              />
            </Labelled>
            {children}
          </>
        )}
      </div>
      {!editable && ref.value !== '' && <ServiceIsLine comparison={draft} />}
      {trouble !== null && (
        <p className="text-xs text-warning" data-testid="service-value-trouble">
          {t(`automation.serviceIs.trouble.${trouble}`)}
        </p>
      )}
      {trouble === null && !itemsPending && declared && service && isAskable(draft, service) && (
        <ServiceReadingLine reference={ref} declared={declared} />
      )}
    </div>
  )
}
